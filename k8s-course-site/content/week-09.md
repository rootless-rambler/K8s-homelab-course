---
week: 9
phase: 3
title: etcd and high availability
short: etcd and high availability
cluster: lab-kubeadm
branch: phase-03/week-09-etcd-ha
summary: Take an etcd snapshot with `etcdctl` and restore it into a working cluster. Rebuild the control plane as three nodes behind a load balancer such as HAProxy, and kill one to watch the cluster keep working.
lede: etcd holds every object in the cluster, so its backup is your cluster backup. This week you take and restore snapshots until it's routine, then grow lab-kubeadm to three control planes behind HAProxy and pull nodes out from under it.
links: etcd ha etcdio
---
Six sessions: five evenings of about 2 hours and a longer weekend session. All of it happens on lab-kubeadm.

Last week you built a cluster with one brain. This week is about not losing it. First you meet **etcd**, the database where the cluster keeps everything, and learn to back it up and restore it: an exam favourite and the single most important skill for a real cluster. Then you give the cluster three brains behind a load balancer, and switch machines off to see what survives. The days have the same shape as before: **Learn** (read it first), **Do** (steps with what you should see), **Check yourself** (answers hidden until you click). If a day needs you to read something on another website, a bold box at the top of the day says so.

Days 1 and 2 use the single control plane from week 8, because restoring a one-member etcd is the exam-style task. From day 3 you add `lb1`, `cp2` and `cp3`; the host needs about 9 GB more RAM for them (1 GB for `lb1`, 4 GB each for `cp2` and `cp3`).

### Addresses this week

| Machine | Address | vCPU | RAM | Disk | Role |
|---|---|---|---|---|---|
| `lb1` | 192.168.122.10 | 1 | 1 GB | 10 GB | HAProxy load balancer; `cp.lab` moves here on day 4 |
| `cp1` | 192.168.122.11 | 2 | 4 GB | 40 GB | First control plane (from week 8) |
| `cp2` | 192.168.122.12 | 2 | 4 GB | 40 GB | Second control plane, prepared with `infra/node-prep.sh control` |
| `cp3` | 192.168.122.13 | 2 | 4 GB | 40 GB | Third control plane, same |

Keep the same Kubernetes minor (v1.36 in the examples, or whatever you chose in week 8) on all three control planes.

### This week's git habit
- Work on the branch `phase-03/week-09-etcd-ha`, created on day 1.
- Put scripts and configs in `infra/` (etcd, HAProxy), timed tasks in `drills/` and worked answers in `drills/solutions/`.
- Never commit an etcd snapshot: it contains every Secret in the cluster. Add `*.db` to `.gitignore` on day 2.
- End every day with a commit. Day 6 pushes, opens a pull request and merges it.

## Day 1: Meet etcd
Goal: Install the etcd tools that match your cluster, talk to etcd with its certificates, and see how Kubernetes stores objects.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The etcd version number comes from your own cluster in step 1.
:::

### Learn (30 min)

#### The problem: where does the cluster keep its memory?
When you `kubectl apply` a Deployment, the API server checks it and then has to write it down somewhere, so that it's still there after a reboot and every controller sees the same thing. That somewhere is **etcd** (say "et-see-dee"). Every object you've ever created (Deployments, Secrets, ConfigMaps, Nodes, RBAC rules) is a row in etcd. The pods running on your workers are just the cluster *acting on* what etcd says.

So: **lose etcd and you lose the cluster.** Back up etcd and you have backed up the cluster's entire state. That's why this week starts here.

#### The analogy: a notebook kept by a committee
etcd is a **key-value store**: a giant notebook where each line is a name (key) and some data (value), like `/registry/deployments/default/web` → *the Deployment object*.

For safety, real clusters run several etcd **members**, each with its own copy of the notebook. They act like a committee with strict rules:
- The committee elects a **leader**. Only the leader accepts new entries.
- An entry counts as written only once **more than half** of the members have it. That majority is called **quorum**.
- If the leader disappears, the rest hold a new election.

The rules are called **Raft**. The "more than half" rule is what stops two halves of a split network from both thinking they're in charge and writing different things.

| Members | Quorum (majority) | Can lose |
|---|---|---|
| 1 | 1 | 0 |
| 2 | 2 | 0 |
| 3 | 2 | 1 |
| 4 | 3 | 1 |
| 5 | 3 | 2 |

Read the table: 2 members tolerate no failures (worse than 1, because now *either* machine dying stops writes), and 4 tolerate no more than 3. That's why etcd clusters are always an odd size. Where the analogy breaks: a real committee can argue; Raft never does, it just counts.

#### Who talks to etcd
**Only the API server.** The scheduler, the controller manager, the kubelets and you all go through the API server. etcd itself knows nothing about Kubernetes; it stores bytes under keys. The API server writes objects under `/registry/<resource>/<namespace>/<name>` in a compact binary format (protobuf).

One important consequence: **Secrets are stored as plain data in etcd** unless you turn on *encryption at rest*. Base64 in a Secret manifest is just an encoding, not encryption. Anyone who can read etcd (or a snapshot file) can read every password in the cluster. You will see this with your own eyes in step 5.

#### etcd's guard: mutual TLS
Because etcd holds everything, kubeadm locks it down. etcd has its **own CA** in `/etc/kubernetes/pki/etcd/`, separate from the cluster CA, and it only accepts clients that present a certificate signed by that CA. It's like a vault that checks your ID card *and* makes you check its ID card (that's "mutual" TLS). So every command you send to etcd needs four things:

```yaml What every etcdctl command needs, annotated
ETCDCTL_ENDPOINTS: https://127.0.0.1:2379             # where etcd listens for clients (on cp1 itself)
ETCDCTL_CACERT:    /etc/kubernetes/pki/etcd/ca.crt     # the etcd CA: lets me check etcd's ID card
ETCDCTL_CERT:      /etc/kubernetes/pki/etcd/server.crt # my ID card, signed by the etcd CA
ETCDCTL_KEY:       /etc/kubernetes/pki/etcd/server.key # the private key that proves the card is mine
```

etcdctl reads these from environment variables with exactly those names, or from the flags `--endpoints`, `--cacert`, `--cert` and `--key`. The key files are readable only by root, hence `sudo`.

#### Two tools: etcdctl and etcdutl
- **`etcdctl`** is the *client*. It talks to a running etcd over the network: list members, check health, read keys, take a snapshot.
- **`etcdutl`** is the *offline* tool. It works directly on files, with no running etcd needed: check a snapshot file, restore a snapshot into a new data directory.

Older guides (and many exam tips online) use `etcdctl snapshot restore`. In etcd 3.6 that was removed from `etcdctl`, along with `snapshot status`; both live in `etcdutl` now. This course uses `etcdutl` for both.

#### Words you just met

| Word | Plain meaning |
|---|---|
| etcd | The key-value database that stores every Kubernetes object |
| Member | One etcd server; a cluster has 1, 3 or 5 of them |
| Raft | The rules etcd members use to elect a leader and agree on writes |
| Quorum | More than half of the members; needed for any write |
| Encryption at rest | Making the API server encrypt Secrets before they go into etcd |
| Mutual TLS | Both sides show a certificate and check the other's |
| `etcdctl` / `etcdutl` | The online client / the offline file tool |

### Do
1. **Start the branch and find the etcd version your cluster runs:**
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-03/week-09-etcd-ha
   kubectl config use-context lab-kubeadm
   kubectl -n kube-system get pod etcd-cp1 -o jsonpath='{.spec.containers[0].image}{"\n"}'
   ```
   You should see something like `registry.k8s.io/etcd:3.6.5-0`. The etcd version is the part before `-0`, so here `v3.6.5`. Your number may differ: use yours.

2. **Install matching `etcdctl` and `etcdutl` on `cp1`** from the official release on GitHub:
   ```bash
   ssh lab@cp1
   ETCD_VER=v3.6.5      # set to the version from step 1, with a leading v
   curl -sL https://github.com/etcd-io/etcd/releases/download/${ETCD_VER}/etcd-${ETCD_VER}-linux-amd64.tar.gz | tar xz -C /tmp
   sudo install -m 755 /tmp/etcd-${ETCD_VER}-linux-amd64/{etcdctl,etcdutl} /usr/bin/
   etcdctl version; etcdutl version
   ```
   Both should print `etcdctl version: 3.6.5` (and `etcdutl version: 3.6.5`) plus an API version. If `tar` complains `not in gzip format`, the download was an error page because the version string is wrong; check step 1.

   Why `/usr/bin` and not the usual `/usr/local/bin`? On Rocky, `sudo` only searches a short, fixed list of folders (its `secure_path`), and `/usr/local/bin` isn't on it, so `sudo etcdctl` would say "command not found". No Rocky package provides these files, so `/usr/bin` is safe on a lab VM.

3. **Save the four connection settings in a file, then ask etcd about itself.** `sudo -E` means "run as root but keep my environment variables", so the `ETCDCTL_*` settings reach etcdctl:
   ```bash
   cat > ~/etcd.env <<'EOF'
   export ETCDCTL_ENDPOINTS=https://127.0.0.1:2379
   export ETCDCTL_CACERT=/etc/kubernetes/pki/etcd/ca.crt
   export ETCDCTL_CERT=/etc/kubernetes/pki/etcd/server.crt
   export ETCDCTL_KEY=/etc/kubernetes/pki/etcd/server.key
   EOF
   source ~/etcd.env
   sudo -E etcdctl member list -w table
   sudo -E etcdctl endpoint status -w table
   sudo -E etcdctl endpoint health
   ```
   You should see something like:
   ```text Expected output, roughly
   +------------------+---------+------+-----------------------------+-----------------------------+------------+
   |        ID        | STATUS  | NAME |         PEER ADDRS          |        CLIENT ADDRS         | IS LEARNER |
   +------------------+---------+------+-----------------------------+-----------------------------+------------+
   | 8e9e05c52164694d | started |  cp1 | https://192.168.122.11:2380 | https://192.168.122.11:2379 |      false |
   +------------------+---------+------+-----------------------------+-----------------------------+------------+

   +------------------------+------------------+---------+-----------+-----------+...+------------+...
   |        ENDPOINT        |        ID        | VERSION |  DB SIZE  | IS LEADER |...| RAFT INDEX |...
   +------------------------+------------------+---------+-----------+-----------+...+------------+...
   | https://127.0.0.1:2379 | 8e9e05c52164694d |   3.6.5 |  4.2 MB   |      true |...|      48211 |...

   https://127.0.0.1:2379 is healthy: successfully committed proposal: took = 4.1ms
   ```
   How to read it: one member, named `cp1`. **Peer address** (port 2380) is where members talk to each other; **client address** (port 2379) is where the API server and etcdctl connect. `IS LEADER true` because a committee of one always elects itself. Note the `NAME` and the peer address: you need both tomorrow. (The status table has more columns than shown here.)

4. **See how Kubernetes lays out its keys,** without dumping the values:
   ```bash
   sudo -E etcdctl get /registry --prefix --keys-only | grep -v '^$' | head -20
   sudo -E etcdctl get /registry --prefix --keys-only | grep -v '^$' | cut -d/ -f3 | sort | uniq -c | sort -rn | head
   ```
   `--prefix` means "every key starting with this", `--keys-only` hides the values, and `grep -v '^$'` drops the blank lines etcdctl prints between keys. The first command shows the first 20 keys in alphabetical order, probably Calico's CRDs under `/registry/apiextensions.k8s.io/...`; every key has the shape `/registry/<resource>/<namespace>/<name>`, such as `/registry/pods/kube-system/etcd-cp1`. The second counts keys by resource type, something like `45 pods`, `40 events`, `38 clusterroles`...

5. **See for yourself that a Secret is readable in etcd:**
   ```bash
   kubectl create secret generic etcd-demo --from-literal=password=visible-in-etcd
   sudo -E etcdctl get /registry/secrets/default/etcd-demo | strings | grep visible
   kubectl delete secret etcd-demo
   ```
   (`kubectl` works on `cp1` because you set up `~/.kube/config` there last week.) The `grep` prints a line containing `visible-in-etcd`: the password, in plain text, read straight from the database. `strings` pulls readable text out of the binary protobuf. Write in `notes/week-09.md`: "Secrets are not encrypted in etcd by default; encryption at rest fixes it; snapshots contain every Secret." The reference below shows what encryption at rest looks like; you don't need to turn it on now.

6. **Break it on purpose: forget the certificates.** Open a fresh shell on `cp1` that hasn't sourced the env file, or run:
   ```bash
   sudo etcdctl endpoint health
   ```
   Plain `sudo` (without `-E`) drops your environment, so etcdctl uses its defaults: no certificates and `127.0.0.1:2379` over plain HTTP. After a few seconds you should get an error such as `127.0.0.1:2379 is unhealthy: failed to commit proposal: context deadline exceeded` and `Error: unhealthy cluster`. The server's log calls this a rejected TLS handshake. Learn the shape of this error: in the exam, "deadline exceeded" from etcdctl almost always means a missing or wrong `--cacert`, `--cert`, `--key` or `https://` endpoint. Leave `cp1` with `exit`.

7. **Commit the env file template.** It holds file paths, not secrets:
   ```bash
   mkdir -p infra/etcd && scp lab@cp1:etcd.env infra/etcd/etcd.env
   git add infra && git commit -m "feat: etcdctl environment for lab-kubeadm"
   ```

8. **Teach the build script to put the tools back.** The next time `infra/build-lab-kubeadm.sh` builds `cp1`, it comes up without `etcdctl`, `etcdutl` or `~/etcd.env`, and you'd be repeating steps 2 and 3 by hand. A rebuild script should give you back the whole working cluster in one go, so add an "add-ons" stage. Paste it just above the script's last line (the `echo "Now merge ..."`), so it runs after stage 6 has copied the kubeconfig and the reminder still prints last:
   ```bash Add to infra/build-lab-kubeadm.sh, above the last line
   echo "== 7. add-ons"
   export KUBECONFIG=$HOME/.kube/lab-kubeadm.conf   # the file stage 6 just copied; only this script sees it
   # etcd tools on cp1, matching the etcd the cluster runs (week 9 Day 1)
   ETCD_VER=v$(kubectl -n kube-system get pod etcd-cp1 -o jsonpath='{.spec.containers[0].image}' | sed 's/.*://; s/-.*//')
   scp -q etcd/etcd.env lab@cp1:
   ssh lab@cp1 "set -e
     if ! etcdutl version 2>/dev/null | grep -q ${ETCD_VER#v}; then
       curl -sfL https://github.com/etcd-io/etcd/releases/download/$ETCD_VER/etcd-$ETCD_VER-linux-amd64.tar.gz | tar xz -C /tmp
       sudo install -m 755 /tmp/etcd-$ETCD_VER-linux-amd64/{etcdctl,etcdutl} /usr/bin/
     fi
     etcdutl version"
   ```
   How to read it: the version comes from the cluster's own etcd image, exactly as in step 1, so after an upgrade the next rebuild fetches matching tools without you editing anything. The `if` skips the download when the right version is already there, so running the stage twice does no harm (the word for that is *idempotent*, and every add-on you put here should be). `set -e` inside the quotes stops the commands on `cp1` at the first failure; the `ssh` then fails too, and the script's own `set -e` stops the build. The `sed` turns `registry.k8s.io/etcd:3.6.5-0` into `3.6.5`. Check the syntax and commit:
   ```bash
   bash -n infra/build-lab-kubeadm.sh && git add infra && git commit -m "feat: build script restores the etcd tools"
   ```
   `bash -n` reads the script for syntax errors without running it, so no output means no errors. The real test is the next rebuild (Day 6 or week 10): `cp1` should have both tools and `~/etcd.env` without you typing anything.

:::details Reference: the same command with flags, and encryption at rest
```bash
sudo etcdctl --endpoints=https://127.0.0.1:2379 \
  --cacert=/etc/kubernetes/pki/etcd/ca.crt \
  --cert=/etc/kubernetes/pki/etcd/server.crt \
  --key=/etc/kubernetes/pki/etcd/server.key member list -w table
```
```yaml An EncryptionConfiguration, annotated
apiVersion: apiserver.config.k8s.io/v1
kind: EncryptionConfiguration
resources:
  - resources: [secrets]            # which resource types to encrypt
    providers:                      # the first one is used for new writes
      - aescbc:
          keys:
            - name: key1
              secret: <base64 of 32 random bytes>   # e.g. head -c 32 /dev/urandom | base64
      - identity: {}                # "no encryption": lets the API server still read old, unencrypted data
```
The API server reads that file through its `--encryption-provider-config` flag (plus a volume mount for the file in its static pod manifest). After enabling it, existing Secrets stay unencrypted until they are rewritten. This command rewrites them all:
```bash
kubectl get secrets -A -o json | kubectl replace -f -
```
:::

### Check yourself

:::details How many members can fail in a 5-member etcd cluster before writes stop?
Two. Quorum for 5 is 3, so with 2 down the remaining 3 still form a majority. A third failure stops writes.
:::

:::details Which four settings does every `etcdctl` command need on a kubeadm cluster, and where do the files live?
The endpoint (`https://127.0.0.1:2379`), the etcd CA (`/etc/kubernetes/pki/etcd/ca.crt`), a client certificate (`/etc/kubernetes/pki/etcd/server.crt`) and its key (`/etc/kubernetes/pki/etcd/server.key`).
:::

:::details Which component is the only client of etcd?
The API server. Everything else goes through the API server.
:::

:::details Why is a 2-member etcd worse than a 1-member etcd?
Quorum for 2 is 2, so losing either member stops writes. You have doubled the number of machines that can break the cluster without gaining any tolerance.
:::

:::details What's the difference between `etcdctl` and `etcdutl`?
`etcdctl` talks to a running etcd over the network (health, members, keys, snapshot save). `etcdutl` works on files offline (snapshot status, snapshot restore).
:::

Extra reading (optional): the Kubernetes page "Operating etcd clusters for Kubernetes" and "Encrypting Confidential Data at Rest".

Docs: etcd etcdio encrypt

## Day 2: Snapshot and restore
Goal: Take a snapshot, change the cluster, restore the snapshot, and prove the cluster went back in time.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (30 min)

#### The problem: undo for the whole cluster
Someone deletes a namespace full of apps, or an upgrade goes wrong, or the control plane's disk dies. Because the whole state of the cluster is in etcd, a copy of etcd from before the accident is a way back. That copy is a **snapshot**, and putting it back is a **restore**. It's an exam task you should be able to do half asleep, and the one procedure that saves a real cluster.

#### The analogy: a photo of the notebook
A snapshot is a photo of every page of etcd's notebook at one moment. Taking it doesn't disturb anyone; etcd keeps working while you take it.

A restore is **time travel**, and that is the part to think about. When you restore, the cluster's memory goes back to the moment of the photo. Anything created after it is forgotten: Deployments, Secrets, even the record of pods that are still running on the workers. The controllers then wake up in the past and make reality match: pods the cluster no longer remembers get removed, and pods it does remember get recreated if they're missing.

Where the analogy breaks: you don't paste the photo over the old notebook. You build a **new notebook** from the photo, in a new folder, and then tell etcd to use the new one. The old folder stays untouched, which means a botched restore can be undone by pointing back.

#### Taking the photo
```bash
etcdctl snapshot save FILE        # online: asks the running etcd for a consistent copy
etcdutl snapshot status FILE      # offline: checks the file and prints hash, revision, keys, size
```
`snapshot save` needs the usual four connection settings from day 1. `status` reads only the file, so it needs no certificates.

#### The restore, step by step

```text Restore on a single control plane
1. Stop the writers     move kube-apiserver, controller-manager and scheduler manifests out
2. Build new notebook   etcdutl snapshot restore SNAP --data-dir /var/lib/etcd-restore ...
3. Point etcd at it     edit the etcd-data hostPath in etcd.yaml: /var/lib/etcd -> /var/lib/etcd-restore
                        (the kubelet sees the change and restarts etcd on the new data)
4. Start the writers    move the three manifests back; restart the kubelet
5. Check                the marker from before the snapshot exists; the one from after doesn't
```

Why stop the writers first? If the API server keeps running, it keeps writing to the old etcd and holds a picture of the "present" in its caches. Stopping it means nothing writes during the swap, and when it starts again it reads only the restored past. The controller manager and scheduler are restarted too, because they also cache cluster state and could act on stale data.

#### Why the `hostPath`, and what to change
etcd runs in a static pod. Its manifest mounts a folder from the node into the container:

```yaml The part of /etc/kubernetes/manifests/etcd.yaml that matters, annotated
spec:
  containers:
  - command:
    - etcd
    - --data-dir=/var/lib/etcd              # path INSIDE the container: leave it alone
    - --name=cp1                            # this member's name
    - --initial-advertise-peer-urls=https://192.168.122.11:2380
    - --initial-cluster=cp1=https://192.168.122.11:2380
    ...
    volumeMounts:
    - mountPath: /var/lib/etcd              # inside the container: leave it alone
      name: etcd-data
  volumes:
  - hostPath:
      path: /etc/kubernetes/pki/etcd        # certificates: leave it alone
      type: DirectoryOrCreate
    name: etcd-certs
  - hostPath:
      path: /var/lib/etcd                   # ON THE NODE: change THIS ONE to /var/lib/etcd-restore
      type: DirectoryOrCreate
    name: etcd-data
```

Only the node-side folder of the volume named `etcd-data` changes. Inside the container etcd still sees `/var/lib/etcd`, but it now contains the restored data. Note `type: DirectoryOrCreate`: if you point it at a folder that doesn't exist, the kubelet creates an empty one and etcd happily starts a brand-new, empty cluster. You'll see that in step 6.

#### Why give the restore a name and a peer address
`etcdutl snapshot restore` writes new cluster membership into the new folder. If you give it no names, the member is called `default` with the address `http://localhost:2380`. A single member runs fine like that, but on day 4 you add two more control planes, and they would be told to find `cp1` at `localhost`, which fails. So restore with the same name and peer address etcd already has (you saw them in `member list` yesterday):

```bash
--name cp1 \
--initial-cluster cp1=https://192.168.122.11:2380 \
--initial-advertise-peer-urls https://192.168.122.11:2380
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Snapshot | A consistent copy of all of etcd at one moment, in one file |
| Restore | Building a new etcd data folder from a snapshot |
| Data directory | The folder where etcd keeps its database files (`/var/lib/etcd` on the node) |
| Revision | etcd's counter that goes up by one with every change; a snapshot records the revision it was taken at |
| Peer URL | The address other etcd members use to reach this one (port 2380) |

### Do
1. **Keep snapshots out of git**, before you make any. A snapshot holds every Secret:
   ```bash
   cd ~/k8s-lab && echo '*.db' >> .gitignore && git add .gitignore
   ```

2. **Create a marker, take a snapshot, then create a second marker:**
   ```bash
   kubectl create deploy before --image=nginx:stable
   ssh lab@cp1
   source ~/etcd.env
   sudo mkdir -p /var/backups/etcd
   SNAP=/var/backups/etcd/snap-$(date +%F-%H%M).db
   sudo -E etcdctl snapshot save $SNAP
   sudo etcdutl snapshot status $SNAP -w table
   exit
   kubectl create deploy after --image=nginx:stable
   kubectl get deploy
   ```
   `snapshot save` prints a few log lines and ends with `Snapshot saved at /var/backups/etcd/snap-2026-12-17-1930.db`. `status` prints:
   ```text Expected output, roughly
   +----------+----------+------------+------------+
   |   HASH   | REVISION | TOTAL KEYS | TOTAL SIZE |
   +----------+----------+------------+------------+
   | 7ef8a1c2 |    52344 |       1123 |     4.3 MB |
   +----------+----------+------------+------------+
   ```
   How to read it: the hash proves the file is intact; the revision is the moment the photo was taken; a size of a few MB and a thousand-odd keys is right for a small cluster. A snapshot of a few KB is suspicious. `get deploy` lists `before` and `after` (plus anything else you have running in `default`).

3. **Restore on `cp1`.** Read each comment as you type:
   ```bash
   ssh lab@cp1
   SNAP=$(ls -t /var/backups/etcd/snap-*.db | head -1); echo $SNAP
   # 1. stop the writers
   sudo mkdir -p /root/hold
   sudo mv /etc/kubernetes/manifests/{kube-apiserver,kube-controller-manager,kube-scheduler}.yaml /root/hold/
   sleep 20; sudo crictl ps | grep -E 'kube-(apiserver|controller|scheduler)'   # no output = all three stopped
   # 2. build the new notebook
   sudo etcdutl snapshot restore $SNAP --data-dir /var/lib/etcd-restore \
     --name cp1 \
     --initial-cluster cp1=https://192.168.122.11:2380 \
     --initial-advertise-peer-urls https://192.168.122.11:2380
   # 3. point etcd at it
   sudo sed -i 's#path: /var/lib/etcd$#path: /var/lib/etcd-restore#' /etc/kubernetes/manifests/etcd.yaml
   sudo grep -n -A1 'hostPath' /etc/kubernetes/manifests/etcd.yaml
   watch sudo crictl ps --name etcd          # wait for a NEW container id (CREATED a few seconds ago), then Ctrl+C
   ```
   The restore prints a few log lines about restoring the snapshot and adding member `cp1`; no `Error`. If it says the data directory already exists, you're repeating the exercise: pick a new folder name (`/var/lib/etcd-restore2`) and use it in the `sed` too.

   The `grep` should show `path: /etc/kubernetes/pki/etcd` and `path: /var/lib/etcd-restore`. If the `sed` matched nothing (still `/var/lib/etcd`), check for trailing spaces and edit the line by hand with `sudo vi`. The `sed` only matches lines ending in exactly `path: /var/lib/etcd`, so `mountPath: /var/lib/etcd` (capital P) and `--data-dir=/var/lib/etcd` are left alone, as they should be.

   Within about 30 seconds `crictl ps` shows an etcd container with a new ID and a recent CREATED time: the kubelet noticed the manifest change and restarted etcd on the restored data.

4. **Start the writers again and check you went back in time:**
   ```bash
   sudo mv /root/hold/*.yaml /etc/kubernetes/manifests/
   sudo systemctl restart kubelet
   sleep 60; kubectl get deploy
   kubectl get nodes; kubectl get pods -A | grep -v Running
   ```
   The API server takes up to a minute; until then `kubectl` says `connection refused` or `The connection to the server cp.lab:6443 was refused`, which is fine. Then:
   ```text Expected output, roughly
   NAME     READY   UP-TO-DATE   AVAILABLE   AGE
   before   1/1     1            1           12m
   ```
   `before` is there and `after` is gone: the cluster is back at the moment of the snapshot. All nodes should be `Ready`, and the last command should print only its header line once things settle (a pod or two restarting for a minute is normal).

5. **Find the ghosts of `after`.** Its pod was running on a worker when you restored, and the restored cluster has no record of it. From the host:
   ```bash
   exit
   kubectl get pods -o wide | grep before
   for w in worker1 worker2; do echo "== $w"; ssh lab@$w 'sudo crictl pods | grep after'; done
   ```
   Depending on how fast you were, you may still see an `after-...` pod sandbox on one worker, or nothing. Either way, within a minute or so it's gone: the kubelet asked the API server "which pods should I run?", got a list without that pod, and removed it. That's the controllers making reality match the restored past.

6. **Break it on purpose, twice.** Each break teaches one piece of the procedure.

   **Break A: restore but forget to repoint etcd.** Create a marker, then do a restore *without* the `sed` step:
   ```bash
   kubectl create deploy after2 --image=nginx:stable
   ssh lab@cp1
   SNAP=$(ls -t /var/backups/etcd/snap-*.db | head -1)
   sudo mv /etc/kubernetes/manifests/{kube-apiserver,kube-controller-manager,kube-scheduler}.yaml /root/hold/
   sudo etcdutl snapshot restore $SNAP --data-dir /var/lib/etcd-restore2 --name cp1 \
     --initial-cluster cp1=https://192.168.122.11:2380 --initial-advertise-peer-urls https://192.168.122.11:2380
   sudo mv /root/hold/*.yaml /etc/kubernetes/manifests/
   sleep 60; kubectl get deploy after2
   ```
   `after2` is still there. Nothing went back in time, because a restore only *writes a folder*. Until the manifest points at that folder, etcd ignores it. That is the most common reason a restore "didn't work" in the exam.

   **Break B: point etcd at an empty folder** (with the API server stopped, so nothing reacts):
   ```bash
   sudo mv /etc/kubernetes/manifests/kube-apiserver.yaml /root/hold/
   sudo sed -i 's#path: /var/lib/etcd-restore$#path: /var/lib/etcd-empty#' /etc/kubernetes/manifests/etcd.yaml
   sleep 40; source ~/etcd.env
   sudo -E etcdctl get /registry --prefix --keys-only | grep -vc '^$'
   ```
   The count is `0`: the kubelet created the missing folder and etcd started a brand-new, empty cluster. If you started the API server now, it would be a cluster with no Deployments, no Secrets and no RBAC rules beyond the defaults. A typo in the path does that. Put it right:
   ```bash
   sudo sed -i 's#path: /var/lib/etcd-empty$#path: /var/lib/etcd-restore#' /etc/kubernetes/manifests/etcd.yaml
   sleep 40; sudo -E etcdctl get /registry --prefix --keys-only | grep -vc '^$'     # back to about a thousand
   sudo mv /root/hold/kube-apiserver.yaml /etc/kubernetes/manifests/
   sudo rm -rf /var/lib/etcd-empty /var/lib/etcd-restore2
   exit
   kubectl delete deploy after2 before
   ```
   Leave the cluster running on `/var/lib/etcd-restore`. That's fine; the folder name doesn't matter, only that the manifest points at it.

7. **Write the drill and your procedure, then commit.** In `drills/etcd/restore.md` write the task as an exam question (setup, task, how to check, time budget 10 minutes). In `drills/solutions/etcd/restore.md` write your procedure from memory, then correct it against the reference below.
   ```bash
   git add .gitignore drills && git commit -m "drill: etcd snapshot and restore procedure"
   ```

:::note
**On a cluster with several etcd members** the restore is harder: every member is restored from the *same* snapshot, each with its own `--name` and `--initial-advertise-peer-urls`, and all with the same `--initial-cluster` listing every member. That's why you practise on one member first. Day 6 shows the multi-member shape.
:::

:::details Reference: single-member restore procedure
```bash
SNAP=/var/backups/etcd/snap-YYYY-MM-DD-HHMM.db
sudo etcdutl snapshot status $SNAP -w table                       # 0. is the file good?
sudo mkdir -p /root/hold                                          # 1. stop the writers
sudo mv /etc/kubernetes/manifests/{kube-apiserver,kube-controller-manager,kube-scheduler}.yaml /root/hold/
sudo etcdutl snapshot restore $SNAP --data-dir /var/lib/etcd-restore \
  --name cp1 --initial-cluster cp1=https://192.168.122.11:2380 \
  --initial-advertise-peer-urls https://192.168.122.11:2380      # 2. new data folder
sudo sed -i 's#path: /var/lib/etcd$#path: /var/lib/etcd-restore#' /etc/kubernetes/manifests/etcd.yaml   # 3. repoint
sudo crictl ps --name etcd                                        #    new container running
sudo mv /root/hold/*.yaml /etc/kubernetes/manifests/              # 4. start the writers
sudo systemctl restart kubelet
kubectl get deploy                                                # 5. marker "before" present, "after" gone
```
Only the `hostPath` of the volume named `etcd-data` changes; leave `etcd-certs`, `--data-dir` and `mountPath` alone. In the exam, the task tells you the name, addresses and paths to use; read them from `etcd.yaml` if it doesn't.
:::

### Check yourself

:::details Why restore into a new directory rather than over `/var/lib/etcd`?
`etcdutl` refuses to restore into a folder that exists, and you don't want to destroy the live data before you know the restore worked. With a new folder, undoing a bad restore is just pointing the `hostPath` back.
:::

:::details Why move the API server manifest out during the restore?
So nothing writes to etcd while you swap its data, and so the API server starts fresh afterwards instead of serving cached "present" state on top of a restored past. The controller manager and scheduler are stopped for the same reason.
:::

:::details After the restore, a pod from `after` is still running on a worker. Why, and what happens next?
The pod existed when you restored, but the restored etcd has no record of it. Its containers keep running until the kubelet syncs with the API server, sees the pod isn't in its list, and removes it.
:::

:::details You did the restore and nothing changed. What did you most likely forget?
To change the `etcd-data` `hostPath` in `etcd.yaml` to the new folder. The restore only writes a folder; etcd keeps using the old one until the manifest points elsewhere.
:::

Extra reading (optional): the Kubernetes page "Operating etcd clusters" (backing up and restoring sections) and the etcd project's "Disaster recovery" guide.

Docs: etcd etcdrecovery etcdutlref

## Day 3: A load balancer for the API
Goal: An HAProxy VM that health-checks API servers and forwards TCP 6443 to them, with SELinux enforcing.

:::note
**Outside reading needed today: none.** The HAProxy configuration below follows the pattern in the kubeadm project's own HA guide, so you don't need to look anything up.
:::

### Learn (25 min)

#### The problem: one phone number, three receptionists
Tomorrow the cluster gets three API servers, on `cp1`, `cp2` and `cp3`. But every kubeconfig, every kubelet and every pod that talks to Kubernetes has exactly one address written in it: `cp.lab:6443`. If that name pointed at `cp1` and `cp1` died, all of them would lose the cluster, even with two healthy API servers left.

The fix is a **load balancer**: one address in front, several API servers behind. Clients call the one address; the load balancer passes each connection to a healthy API server.

#### The analogy: a switchboard operator
Picture an office with one public phone number and three receptionists. A switchboard operator answers every call and puts it through to a receptionist who is at their desk. Every few seconds, the operator rings each desk on an internal line: "are you there?" A receptionist who doesn't answer three times in a row gets skipped until they answer twice again.

- The phone number is `cp.lab:6443`.
- The switchboard is **HAProxy** on `lb1`.
- The receptionists are the three API servers.
- The "are you there?" call is a **health check**: an HTTPS request for `/healthz`, which an API server answers with `ok` when it's healthy. kubeadm lets anyone read `/healthz` without logging in, so HAProxy needs no credentials.

Where the analogy breaks: the operator never listens to the calls. That's the next point.

#### TCP pass-through: the switchboard can't read the letters
HAProxy here runs in **TCP mode** (layer 4). It forwards the raw encrypted bytes and never decrypts them. The TLS conversation (the encrypted connection) happens directly between `kubectl` and the API server behind. Two consequences:
1. HAProxy needs no certificates or keys of its own. It can't see who you are or what you asked.
2. When `kubectl` connects to `cp.lab`, it checks that the API server's certificate is valid **for the name `cp.lab`**. That's why `controlPlaneEndpoint: cp.lab:6443` was set last week: kubeadm put `cp.lab` into the certificate's SANs (you saw it on week 8 day 5). Without it, every client would reject the connection the moment it went through the load balancer.

```text Day 4 onwards
kubectl, kubelets, pods
        │  https://cp.lab:6443  (cp.lab → 192.168.122.10)
        ▼
   lb1: HAProxy, TCP mode ──health checks GET /healthz every 5s──┐
        │  passes the encrypted connection to a healthy backend   │
        ├──> cp1:6443  kube-apiserver  <──────────────────────────┤
        ├──> cp2:6443  kube-apiserver  <──────────────────────────┤
        └──> cp3:6443  kube-apiserver  <──────────────────────────┘
```

#### The config file, annotated

```text infra/haproxy/haproxy.cfg, annotated (the # comments are optional)
global
    log /dev/log local0          # send logs to the system journal
    maxconn 2000                 # max simultaneous connections

defaults
    log global
    mode tcp                     # layer 4: forward bytes, don't read HTTP
    option tcplog
    timeout connect 5s           # give up connecting to a backend after 5 s
    timeout client 1h            # long timeouts: kubectl watch and kubelets keep connections open
    timeout server 1h

frontend k8s-api                 # the "phone number"
    bind *:6443                  # listen on port 6443 on every address of lb1
    default_backend k8s-api

backend k8s-api                  # the "receptionists"
    option httpchk               # health-check with an HTTP request...
    http-check connect ssl       # ...over TLS...
    http-check send meth GET uri /healthz   # ...for /healthz...
    http-check expect status 200            # ...and only 200 means healthy
    balance roundrobin           # take turns between healthy backends
    default-server inter 5s fall 3 rise 2   # check every 5 s; 3 fails = down; 2 passes = up again
    server cp1 192.168.122.11:6443 check verify none   # "check" = health-check it; "verify none" = don't
    server cp2 192.168.122.12:6443 check verify none   #   validate the API server's cert during the check
    server cp3 192.168.122.13:6443 check verify none

listen stats                     # a small status web page on port 8404
    mode http
    bind *:8404
    stats enable
    stats uri /stats
```

`verify none` applies only to HAProxy's own health check (it doesn't have the cluster CA). Your real traffic is still verified end to end by `kubectl` and the kubelets.

#### SELinux and HAProxy
On Rocky, SELinux keeps HAProxy to the ports its policy expects, mostly web ports. Listening on 6443 and 8404 and connecting to the API servers on 6443 falls outside that. The SELinux **boolean** `haproxy_connect_any` is an on/off switch in the policy that allows HAProxy to use any port. Turning it on is the proper fix; turning SELinux off is not.

In production you'd run two load balancers sharing a floating IP (for example with keepalived), so the load balancer itself isn't a single point of failure. One is enough to learn the pattern, and the course notes this weakness rather than hiding it.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Load balancer | One address in front of several servers, passing each connection to a healthy one |
| Frontend / backend | HAProxy's words for "where I listen" / "where I send traffic" |
| Health check | A regular test request; failing servers are taken out of rotation |
| TCP (layer 4) mode | Forwarding raw bytes without understanding them |
| TLS pass-through | The encrypted connection goes straight through; the load balancer can't decrypt it |
| SELinux boolean | A named on/off switch in the SELinux policy |

### Do
1. **Create the VM and give it the phone book.** The `lb1` line is already in `infra/hosts`:
   ```bash
   cd ~/k8s-lab
   infra/create-vm.sh lb1 1 1024 10 10
   sleep 60; ssh -o StrictHostKeyChecking=accept-new lab@lb1 'cloud-init status --wait'
   scp infra/hosts lab@lb1:/tmp/ && ssh lab@lb1 'cat /tmp/hosts | sudo tee -a /etc/hosts >/dev/null'
   ```
   `cloud-init status --wait` prints dots while it waits, then `status: done`. If SSH is refused, wait another 30 seconds and retry.

2. **Write the config in the repo.** Type it from the annotated version into `infra/haproxy/haproxy.cfg`. You can leave the `# comments` out; HAProxy ignores them either way, and a short file is easier to check.

3. **Install and start HAProxy, with SELinux and firewalld set up properly:**
   ```bash
   scp infra/haproxy/haproxy.cfg lab@lb1:/tmp/
   ssh lab@lb1
   sudo dnf install -y haproxy firewalld
   sudo cp /tmp/haproxy.cfg /etc/haproxy/haproxy.cfg
   sudo haproxy -c -f /etc/haproxy/haproxy.cfg
   sudo setsebool -P haproxy_connect_any 1
   sudo systemctl enable --now firewalld
   sudo firewall-cmd --permanent --add-port=6443/tcp --add-port=8404/tcp && sudo firewall-cmd --reload
   sudo systemctl enable --now haproxy
   systemctl status haproxy --no-pager | head -5
   ```
   `haproxy -c` checks the file without starting anything; it should print `Configuration file is valid`. If it prints an error, it gives the line number: compare that line with the annotated version. `setsebool -P` takes a few seconds (the `-P` makes it permanent across reboots). `systemctl status` should show `active (running)`. Leave `lb1` with `exit`.

4. **Test it from the host before you send any real traffic through it.** Only `cp1` exists so far, so `cp2` and `cp3` should be down:
   ```bash
   curl -sk https://192.168.122.10:6443/healthz; echo
   curl -s 'http://192.168.122.10:8404/stats;csv' | cut -d, -f1,2,18 | grep k8s-api
   ```
   You should see:
   ```text Expected output, roughly
   ok
   k8s-api,FRONTEND,OPEN
   k8s-api,cp1,UP
   k8s-api,cp2,DOWN
   k8s-api,cp3,DOWN
   k8s-api,BACKEND,UP
   ```
   How to read it: `ok` came from `cp1`'s API server, through HAProxy. (`-k` tells curl not to check the certificate, because this test uses an IP address, not `cp.lab`.) The `;csv` URL gives the stats page as comma-separated text; field 1 is the frontend or backend name, field 2 the server, and field 18 its status. The `BACKEND` row is `UP` because at least one server is. You can also open `http://192.168.122.10:8404/stats` in a browser on the host for the coloured version.

   If `curl` hangs or says `Connection refused`, check on `lb1` whether HAProxy is listening and which firewall ports are open:
   ```bash
   sudo ss -ltnp | grep -E '6443|8404'
   sudo firewall-cmd --list-ports
   ```
   If `cp1` shows `DOWN`, read the reason on `lb1`:
   ```bash
   sudo journalctl -u haproxy -n 20 --no-pager
   ```

5. **Break it on purpose: switch the SELinux boolean off.**
   ```bash
   ssh lab@lb1
   sudo setsebool haproxy_connect_any 0
   sudo systemctl restart haproxy; systemctl is-active haproxy
   sudo ausearch -m avc -ts recent | tail -5
   ```
   (Without `-P` the change lasts only until reboot.) Depending on your policy version you will see one of two things: HAProxy **fails to start** (`is-active` prints `failed`) because it may not *bind* to port 6443 or 8404; or it starts but marks `cp1` `DOWN` because it may not *connect* to port 6443. Either way `ausearch` shows `type=AVC ... denied { name_bind }` or `denied { name_connect }` with `comm="haproxy"` and the port number. AVC is SELinux's "access vector cache" denial record: it names the program, the action and the port. That one line is how you prove a problem is SELinux and not HAProxy. Put it back:
   ```bash
   sudo setsebool -P haproxy_connect_any 1
   sudo systemctl restart haproxy; systemctl is-active haproxy
   exit
   ```

6. **Commit:**
   ```bash
   git add infra && git commit -m "feat: haproxy load balancer for the API"
   ```

:::details Reference: diagnosing the load balancer
```bash
sudo haproxy -c -f /etc/haproxy/haproxy.cfg          # config syntax
sudo ss -ltnp | grep -E '6443|8404'                  # is it listening?
getsebool haproxy_connect_any                        # should say: on
sudo ausearch -m avc -ts recent | tail               # SELinux denials
sudo firewall-cmd --list-ports                       # 6443/tcp and 8404/tcp
sudo journalctl -u haproxy -n 20 --no-pager          # health-check results ("Server k8s-api/cp2 is DOWN")
curl -sk https://192.168.122.10:6443/healthz; echo   # ok once a backend is up
```
:::

### Check yourself

:::details Why can HAProxy forward TLS it can't decrypt, and what must the API server's certificate contain?
In TCP mode HAProxy only passes bytes along; the TLS conversation is between the client and the API server. The client checks the certificate against the name it dialled, so the API server's certificate must list `cp.lab` in its SANs, which `controlPlaneEndpoint` made sure of.
:::

:::details What does HAProxy do when a backend's `/healthz` fails three times?
It marks that server DOWN (`fall 3`) and stops sending new connections to it. After two passing checks in a row (`rise 2`) it puts it back.
:::

:::details Which SELinux boolean did you need, and how did you prove it?
`haproxy_connect_any`. With it off, `ausearch -m avc` showed denials for `haproxy` on `name_bind` or `name_connect` for the port; with it on, HAProxy worked.
:::

:::details What is the weak point of this design, and how would production fix it?
`lb1` itself is a single point of failure. Production runs two load balancers sharing a floating IP (for example with keepalived), so one can take over from the other.
:::

Extra reading (optional): the Kubernetes page "Creating Highly Available Clusters with kubeadm" (the load balancer section) and the kubeadm project's "HA considerations" document on GitHub.

Docs: ha haconsider

## Day 4: Three control planes
Goal: Move `cp.lab` to the load balancer, join `cp2` and `cp3` as control planes, and see a three-member etcd.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (30 min)

#### The problem: one brain is a single point of failure
Right now everything depends on `cp1`. If its disk dies, the API server, the scheduler, the controller manager and the only copy of etcd die with it. Workloads keep running for a while, but nothing can be changed, nothing heals, and if your backups are old, the cluster's memory is gone. **High availability (HA)** means running enough copies of the brain that losing one machine changes nothing.

#### Stacked control planes: three complete brains
kubeadm's default HA layout is called **stacked**: each control plane node runs the full set, including its own etcd member.

```text Stacked HA (what you build today)
            lb1 (HAProxy) ── cp.lab:6443
           /        |        \
   cp1             cp2             cp3
   apiserver       apiserver       apiserver      all three serve requests
   scheduler       scheduler       scheduler      one leads, two wait
   controller-mgr  controller-mgr  controller-mgr one leads, two wait
   etcd ◄────────► etcd ◄────────► etcd           one Raft cluster, quorum 2 of 3
```

The alternative, **external etcd**, puts etcd on its own three machines. It separates the two kinds of failure, but needs more machines. Stacked is simpler and is what the exam expects you to know first.

#### Who is active? Three different answers
- **API servers**: all three are active at once. They are stateless (they keep nothing important themselves, it's all in etcd), so HAProxy can send any request to any of them.
- **etcd**: all three hold the data, but one member is the Raft **leader** and handles every write. That's the committee from day 1, now with three members, so one can fail.
- **Scheduler and controller manager**: only **one** of each is active. Two schedulers placing the same pod at once would make a mess, so they use **leader election**: each tries to grab a **Lease** object in `kube-system` (a "talking stick" with an expiry time). The holder keeps renewing it every couple of seconds. If it stops renewing, the lease expires after about 15 seconds and one of the others takes it.

#### How a new control plane gets the keys to the kingdom
A worker joins with a token and a CA hash. A control plane needs much more: it must sign things as the cluster, so it needs the **CA private keys** (cluster CA, front-proxy CA, etcd CA) and the **service account signing key** (`sa.key`). Copying those around by hand is error-prone and risky. kubeadm has a safer way:

1. On `cp1`, `kubeadm init phase upload-certs --upload-certs` encrypts those keys and stores them in a Secret called `kubeadm-certs` in `kube-system`. It prints a **certificate key**: the password to decrypt them.
2. On the new node, `kubeadm join ... --control-plane --certificate-key <key>` downloads the Secret and decrypts it.
3. The Secret is deleted automatically after **two hours**. After that, run step 1 again for a new key.

So a control plane join command carries **three secrets**: the token (may I join?), the CA hash (is this the right cluster?) and the certificate key (unlock the CA keys).

#### Moving `cp.lab` without touching any config
Every kubeconfig and kubelet in the cluster points at `https://cp.lab:6443`. None of them contain `cp1`'s address. So if you change what `cp.lab` *resolves to* (in every `/etc/hosts`, from 192.168.122.11 to 192.168.122.10), the next connection each client makes goes to HAProxy instead, and nothing else needs editing. This is the payoff for setting `controlPlaneEndpoint` last week. (Existing open connections stay on `cp1` until they reconnect, which is harmless because `cp1` is still a backend.)

#### Words you just met

| Word | Plain meaning |
|---|---|
| High availability (HA) | Enough copies that losing one machine doesn't stop the service |
| Stacked etcd | Each control plane node also runs an etcd member |
| External etcd | etcd on separate machines from the control plane |
| Leader election | Several copies agree that only one does the work at a time |
| Lease | A small Kubernetes object used as a renewable "I'm in charge" ticket |
| Certificate key | The password that unlocks the uploaded CA keys during a control plane join |
| Learner | A new etcd member that copies the data before it gets a vote; kubeadm promotes it automatically |

### Do
1. **Create and prepare the two new control plane VMs:**
   ```bash
   cd ~/k8s-lab
   infra/create-vm.sh cp2 2 4096 40 12
   infra/create-vm.sh cp3 2 4096 40 13
   sleep 60
   for h in cp2 cp3; do
     ssh -o StrictHostKeyChecking=accept-new lab@$h 'cloud-init status --wait >/dev/null'
     scp infra/hosts infra/node-prep.sh lab@$h:/tmp/
     ssh lab@$h 'cat /tmp/hosts | sudo tee -a /etc/hosts >/dev/null && sudo K8S_MINOR=v1.36 bash /tmp/node-prep.sh control'
   done
   ```
   Each ends with `prepared cp2 as control with v1.36.x`. The patch number must match `cp1`'s; check it with:
   ```bash
   ssh lab@cp1 kubeadm version -o short
   ```
   If cp2 and cp3 got a newer patch, install `cp1`'s patch on both from the host (replace `1.36.x` with `cp1`'s number):
   ```bash
   for h in cp2 cp3; do ssh lab@$h "sudo dnf install -y kubeadm-1.36.x kubelet-1.36.x kubectl-1.36.x --disableexcludes=kubernetes"; done
   ```

2. **Move `cp.lab` to the load balancer everywhere:** in `infra/hosts`, on the host, and on every VM:
   ```bash
   sed -i -e 's/^192.168.122.11 cp1 cp.lab/192.168.122.11 cp1/' -e 's/^192.168.122.10 lb1$/192.168.122.10 lb1 cp.lab/' infra/hosts
   cat infra/hosts
   for h in localhost cp1 cp2 cp3 worker1 worker2 lb1; do
     if [ $h = localhost ]; then sudo sed -i -e 's/ cp1 cp.lab/ cp1/' -e 's/ lb1$/ lb1 cp.lab/' /etc/hosts
     else ssh lab@$h "sudo sed -i -e 's/ cp1 cp.lab/ cp1/' -e 's/ lb1\$/ lb1 cp.lab/' /etc/hosts"; fi
   done
   getent hosts cp.lab
   for h in cp1 worker1 cp2; do ssh lab@$h 'getent hosts cp.lab'; done
   kubectl get nodes
   ```
   The `cat` should show `192.168.122.10 lb1 cp.lab` and `192.168.122.11 cp1`. Every `getent` must print `192.168.122.10 ... cp.lab`. If one still prints `.11`, that machine's `/etc/hosts` has a slightly different line: log in and fix it by hand with an editor. `kubectl get nodes` still works, and it now goes through HAProxy. You changed no kubeconfig.

3. **Upload the certificates and join `cp2` as a control plane.** The certificate key is a secret, so the commands keep it in a variable instead of printing it:
   ```bash
   KEY=$(ssh lab@cp1 'sudo kubeadm init phase upload-certs --upload-certs 2>/dev/null | tail -1')
   JOIN=$(ssh lab@cp1 'sudo kubeadm token create --print-join-command')
   echo "$JOIN --control-plane --certificate-key <hidden, ${#KEY} characters>"
   ssh lab@cp2 "sudo $JOIN --control-plane --certificate-key $KEY"
   ```
   The `echo` should say the key has 64 characters. The join takes a couple of minutes and ends with something like:
   ```text Expected output, roughly
   This node has joined the cluster and a new control plane instance was created:

   * Certificate signing request was sent to apiserver and approval was received.
   * The Kubelet was informed of the new secure connection details.
   * Control plane label and taint were applied to the new node.
   * The Kubernetes control plane instances scaled up.
   * A new etcd member was added to the local/stacked etcd cluster.
   ```
   If it fails, the error names the phase. A join that fails after preflight leaves files behind. Reset the node before trying again:
   ```bash
   ssh lab@cp2 'sudo kubeadm reset -f'
   ```
   If a half-added etcd member shows up in step 5, remove it as the reference below shows.

4. **Break it on purpose with `cp3`: a wrong certificate key.** Change the last character of the key and try:
   ```bash
   BAD="${KEY%?}0"; [ "$BAD" = "$KEY" ] && BAD="${KEY%?}1"
   ssh lab@cp3 "sudo $JOIN --control-plane --certificate-key $BAD"
   ```
   The join passes preflight, then fails while downloading the certificates, with an error along the lines of `error downloading certs: error decoding certificate key` or a message about failing to decrypt (`message authentication failed`). The wording varies by version; the phase (`download-certs` / `control-plane-prepare`) is the clue. You'd see the same thing with a key older than two hours. Now clean up and do it properly:
   ```bash
   ssh lab@cp3 'sudo kubeadm reset -f'
   ssh lab@cp3 "sudo $JOIN --control-plane --certificate-key $KEY"
   ```

5. **Look at what you built.** Give the new nodes a kubeconfig, then check from several angles:
   ```bash
   for h in cp2 cp3; do ssh lab@$h 'mkdir -p ~/.kube && sudo cp /etc/kubernetes/admin.conf ~/.kube/config && sudo chown $(id -u):$(id -g) ~/.kube/config'; done
   kubectl get nodes
   kubectl -n kube-system get pods -l tier=control-plane -o wide
   ssh lab@cp1 'source ~/etcd.env; sudo -E etcdctl member list -w table'
   kubectl -n kube-system get lease kube-scheduler kube-controller-manager -o custom-columns=NAME:.metadata.name,HOLDER:.spec.holderIdentity
   ```
   You should see three control plane nodes and two workers, all `Ready`, and twelve control plane pods (four per node). The etcd table now has three members:
   ```text Expected output, roughly
   +------------------+---------+------+-----------------------------+-----------------------------+------------+
   |        ID        | STATUS  | NAME |         PEER ADDRS          |        CLIENT ADDRS         | IS LEARNER |
   +------------------+---------+------+-----------------------------+-----------------------------+------------+
   | 2f0b4e8c1a7d9e33 | started |  cp2 | https://192.168.122.12:2380 | https://192.168.122.12:2379 |      false |
   | 8e9e05c52164694d | started |  cp1 | https://192.168.122.11:2380 | https://192.168.122.11:2379 |      false |
   | c41a7f3d02be5f19 | started |  cp3 | https://192.168.122.13:2380 | https://192.168.122.13:2379 |      false |
   +------------------+---------+------+-----------------------------+-----------------------------+------------+

   NAME                      HOLDER
   kube-scheduler            cp1_6c0f2d4e-...
   kube-controller-manager   cp1_91ab33c2-...
   ```
   How to read it: three etcd members, all `started` and none still a learner. Compare the etcd names with `kubectl get nodes`: in stacked HA they match one to one. The lease holders show which node's scheduler and controller manager are actually working; the other two of each are waiting. If `cp1`'s peer address shows `http://localhost:2380`, the day 2 restore was done without `--name` and `--initial-cluster`: that's the trap the day 2 Learn section describes.

6. **Check HAProxy now sees all three API servers:**
   ```bash
   curl -s 'http://192.168.122.10:8404/stats;csv' | cut -d, -f1,2,18 | grep k8s-api
   ```
   `cp1`, `cp2` and `cp3` should all be `UP`.

7. **Write a helper and commit.** Put steps 3 and 4's good path into `infra/join-control-plane.sh` (reference below), then:
   ```bash
   git add infra && git commit -m "feat: three control planes behind haproxy"
   ```

:::details Reference: join-control-plane.sh, and fixing a failed join
```bash infra/join-control-plane.sh
#!/bin/bash
# usage: infra/join-control-plane.sh cp2 cp3 ...
set -euo pipefail
KEY=$(ssh lab@cp1 'sudo kubeadm init phase upload-certs --upload-certs 2>/dev/null | tail -1')
JOIN=$(ssh lab@cp1 'sudo kubeadm token create --print-join-command')
for h in "$@"; do
  echo "=== $h"
  ssh lab@$h "sudo $JOIN --control-plane --certificate-key $KEY"
  ssh lab@$h 'mkdir -p ~/.kube && sudo cp /etc/kubernetes/admin.conf ~/.kube/config && sudo chown $(id -u):$(id -g) ~/.kube/config'
done
```
```bash
# the full shape of a control plane join
sudo kubeadm join cp.lab:6443 --token T --discovery-token-ca-cert-hash sha256:H \
  --control-plane --certificate-key K
# a node that failed to join half way: wipe it
sudo kubeadm reset -f
# and, from a healthy control plane, remove its stale etcd member if one was added
source ~/etcd.env; sudo -E etcdctl member list -w table
sudo -E etcdctl member remove <ID of the broken member>
```
:::

### Check yourself

:::details What does `upload-certs` put in the cluster, and for how long?
The cluster's CA keys, front-proxy CA, etcd CA and service account keys, encrypted, in the Secret `kubeadm-certs` in `kube-system`. It's deleted after two hours. The printed certificate key decrypts it.
:::

:::details How many schedulers are running, and how many are actually scheduling?
Three are running (one per control plane), but only one is scheduling: the holder of the `kube-scheduler` Lease. The others wait to take over.
:::

:::details Why did no kubeconfig need editing when you moved `cp.lab`?
Every kubeconfig and kubelet points at the name `cp.lab`, not an address. Changing what the name resolves to moves every client to the load balancer.
:::

:::details What three secrets does a control plane join carry, and what does each prove?
The bootstrap token (this node may join), the CA cert hash (this is the right cluster) and the certificate key (this node may unlock the CA keys and become a control plane).
:::

Extra reading (optional): the Kubernetes pages "Creating Highly Available Clusters with kubeadm" and "Leases".

Docs: ha kjoin leases

## Day 5: Pull nodes out from under it
Goal: Kill control plane nodes one and two at a time, watch what keeps working and what stops, and bring the cluster back.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### The problem: you only trust HA after you've seen it fail
You built three control planes. On paper the cluster survives one failure. Today you find out what that means in practice: what keeps working, what stops, how long things take, and what you see in each case. The habit to build is **predict first, then break, then compare**. A wrong prediction is the most useful thing you can write down today.

#### Two layers that fail differently
A cluster has two layers, and they depend on each other in only one direction.

- The **control plane** (API servers, etcd, scheduler, controller manager) is where decisions are made: create this, reschedule that, heal this.
- The **data plane** is the workers: the kubelet, containerd, Calico and your running pods, doing the actual work.

Running pods don't ask the control plane for permission to keep running. The kubelet already knows what it should run, containerd keeps the containers alive, and Calico's routes are already in place. So if the whole control plane vanished, **your apps would keep serving traffic**. What stops is change and healing: no new pods, no rescheduling, no `kubectl`.

The analogy: a school where the head teacher's office has burnt down. Lessons already timetabled carry on; teachers know their rooms. But nobody can change the timetable, hire a supply teacher or open a new class until the office is back.

#### What happens when control plane nodes die

| Control planes down | etcd | API | Scheduler / controllers | Running pods |
|---|---|---|---|---|
| 0 of 3 | 3 members, quorum OK | works | one leader each | serve |
| 1 of 3 | 2 of 3 left: still a majority | works (HAProxy skips the dead one) | leadership moves if the leader died | serve |
| 2 of 3 | 1 of 3 left: **no quorum** | fails, even though the survivor's process runs | can't do anything | **still serve** |
| all back | quorum again | works after a minute or two | elect leaders | serve |

Why does the API fail with one healthy API server process left? Because almost every request needs a consistent read or a write in etcd, and the last etcd member refuses both without a majority: it can't know whether the other two have moved on without it. The API server's `/healthz` then fails its etcd check, HAProxy marks that backend down too, and `kubectl` gets an error or hangs.

#### What happens when a worker dies (for the optional step)
1. The kubelet stops renewing its node **heartbeat** (a Lease in the `kube-node-lease` namespace).
2. After about **50 seconds** without one, the node controller marks the node `NotReady` (in current versions; it was 40 seconds in older ones) and adds the taint `node.kubernetes.io/unreachable`.
3. Every pod tolerates that taint for **300 seconds** by default (Kubernetes adds that toleration for you).
4. After that the pods are evicted, and their Deployments create replacements on healthy nodes.

So pods on a dead worker come back elsewhere after about six minutes, not instantly. You can shorten it per pod with your own `tolerationSeconds`.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Data plane | The workers and the pods running on them, as opposed to the control plane |
| Quorum loss | Fewer than a majority of etcd members are up; etcd refuses reads and writes that need agreement |
| Heartbeat | A regular "I'm alive" signal; for nodes, a Lease renewed by the kubelet |
| `NotReady` | The node controller's verdict that a node has stopped reporting |
| Eviction | Removing pods from a node so they can be recreated elsewhere |

### Do
You need **two terminals on the host**: Terminal A for watching, Terminal B for breaking.

1. **Start a live view in Terminal A** (stop it at the end with `Ctrl+C`):
   ```bash
   watch -n2 'kubectl get nodes; kubectl -n kube-system get lease kube-scheduler -o jsonpath="{.spec.holderIdentity}"; echo; curl -s "http://192.168.122.10:8404/stats;csv" | cut -d, -f1,2,18 | grep "k8s-api,cp"'
   ```
   You should see five `Ready` nodes, the scheduler lease holder (probably `cp1_...`) and `cp1`, `cp2`, `cp3` all `UP`.

2. **Kill one control plane hard, then use the cluster normally.** In Terminal B. First write down your prediction: will `kubectl` still work? Will a new Deployment get pods?
   ```bash
   sudo virsh destroy cp2
   kubectl create deploy ha-test --image=nginx:stable --replicas=4
   kubectl get pods -o wide -l app=ha-test
   ssh lab@cp1 'source ~/etcd.env; sudo -E etcdctl endpoint status --cluster -w table'
   ```
   `virsh destroy` pulls `cp2`'s power plug: no clean shutdown. You should see:
   - `kubectl` works and the four `ha-test` pods are `Running` on the workers.
   - The etcd table lists `cp1` and `cp3` (one of them `IS LEADER true`) and prints an error line for `cp2`'s endpoint, something like `Failed to get the status of endpoint https://192.168.122.12:2379 (context deadline exceeded)`.
   - In Terminal A, HAProxy marks `cp2` `DOWN` within about 15 seconds (three failed checks five seconds apart), and about 50 seconds later `kubectl get nodes` shows `cp2 NotReady`. If `cp2` held the scheduler lease, the holder changes to another node.

   **Write down a pod IP** from the `ha-test` list (the `IP` column, for example `10.244.235.130`). You'll need it in step 4, when `kubectl` won't work.

3. **Predict, then kill a second one.** Write your answer first: with two of three control planes down, will `kubectl get pods` work? Will the nginx pods still answer? Then:
   ```bash
   sudo virsh destroy cp3
   kubectl get nodes --request-timeout=15s
   ```
   You should get an error after a while, not a node list. Depending on timing it's something like `Error from server: etcdserver: request timed out`, `Unable to connect to the server: EOF`, or a timeout. Each means the same thing here: the API can't get an answer from etcd. In Terminal A, `watch` shows the same error, and after a little while all three HAProxy backends show `DOWN`, including `cp1`, whose process is fine but whose `/healthz` now fails.

4. **Look at quorum loss from both sides:**
   ```bash
   ssh lab@cp1 'source ~/etcd.env; sudo -E etcdctl endpoint health'
   ssh lab@worker1 'curl -s -o /dev/null -w "%{http_code}\n" http://10.244.235.130'    # use YOUR pod IP
   ```
   The first prints something like `https://127.0.0.1:2379 is unhealthy: failed to commit proposal: context deadline exceeded`: the surviving member is running but can't commit anything alone. The second prints `200`: the nginx pod still serves. That's the two-layer picture from Learn, with your own eyes: no brain, but the body keeps working.

5. **Bring them back and time the recovery:**
   ```bash
   date; sudo virsh start cp2; sudo virsh start cp3
   kubectl get nodes -w --request-timeout=0
   ```
   If the watch errors out at first, just run `kubectl get nodes` again every 15 seconds. Note the time when all five nodes are `Ready` again; one to three minutes is typical. Then confirm etcd healed:
   ```bash
   ssh lab@cp1 'source ~/etcd.env; sudo -E etcdctl endpoint health --cluster'
   ```
   This should print three `is healthy` lines. Nothing to fix by hand: once two members are back, etcd has quorum, the API servers pass their health checks, and HAProxy puts them back in rotation.

6. **Optional (allow 10 minutes): kill a worker and time the eviction.**
   ```bash
   kubectl get pods -o wide -l app=ha-test       # note which pods are on worker2
   date; sudo virsh destroy worker2
   kubectl get pods -o wide -l app=ha-test -w
   ```
   For about five minutes, the pods on `worker2` still say `Running`: the cluster doesn't know yet whether `worker2` is dead or just slow. `kubectl get nodes` shows `worker2 NotReady` after about 50 seconds. Roughly five minutes after that, the old pods go `Terminating` and new ones appear on `worker1`. Bring the worker back and remove the test Deployment:
   ```bash
   sudo virsh start worker2
   kubectl delete deploy ha-test
   ```

7. **Write the timeline and commit.** In `notes/week-09.md`, write what failed when and what recovered when, and each prediction you got wrong in `notes/mistakes.md`.
   ```bash
   git add notes && git commit -m "notes: control plane failure tests"
   ```

:::details What you should have seen, in one table
```text
1 of 3 control planes down:  kubectl works, writes work, HAProxy marks the node DOWN, a lease may move
2 of 3 down:                 kubectl errors or hangs, etcd has no quorum, running pods keep answering
all back up:                 nodes Ready again once etcd re-forms and the API servers pass /healthz
worker down (optional):      NotReady after ~50 s, pods replaced after a further ~300 s
```
:::

### Check yourself

:::details With two of three control planes down, why do running pods keep serving traffic?
Pods are run by the kubelet and containerd on the workers, and their networking is already set up by Calico. None of that needs the control plane once it's running. Only changes and healing need the control plane.
:::

:::details Why does the API server stop answering when its own process is fine?
Its requests need etcd, and the single surviving etcd member has no quorum, so it refuses consistent reads and writes. The API server's health check fails, and HAProxy stops sending it traffic.
:::

:::details How long until a dead worker's pods are recreated elsewhere, and which setting controls it?
About 50 seconds until the node is marked `NotReady`, plus 300 seconds of the default `tolerationSeconds` for the `node.kubernetes.io/unreachable` taint, so roughly six minutes. You can lower `tolerationSeconds` in a pod's own tolerations.
:::

:::details Would a 4th control plane help this cluster survive two failures?
No. With 4 etcd members, quorum is 3, so it still only survives one failure. You'd need 5 members to survive two.
:::

Extra reading (optional): the etcd project's "Failure modes" page and the Kubernetes "Nodes" page (the node controller section).

Docs: ha etcdfail nodes

## Day 6 (weekend): Scheduled backups, timed restore and a one-command HA build
Goal: Snapshot etcd on a schedule to the host, rehearse the backup task against the clock, and extend the build script so lab-kubeadm comes up as HA in one go. Allow about 3 hours.

:::note
**Outside reading needed today: none.** The multi-member restore is explained on this page; the etcd and Kubernetes docs pages at the bottom are optional.
:::

### Learn (20 min)

#### The problem: a backup you take by hand is a backup you forget
On day 2 you took a snapshot by hand. In real life nobody remembers to do that every day, and the snapshot you need is always the one from just before the accident. And a snapshot that sits on `cp1`'s own disk dies with `cp1`. A real backup has four properties:

1. **Automatic**: taken on a schedule without you.
2. **Off the node**: copied somewhere that survives the node dying. Here, the NFS share `/srv/nfs/backups` on the host.
3. **Dated and pruned**: the date in the file name, and old ones deleted so the disk doesn't fill.
4. **Checked**: each file verified with `etcdutl snapshot status`, and a restore actually practised. A backup you've never restored is a hope, not a backup.

#### Why a systemd timer, not a Kubernetes CronJob
You could run the backup as a CronJob inside the cluster. But think about when you need the backup most: when the cluster is broken. A CronJob needs a working API server, scheduler and kubelet to run. A **systemd timer** is a Linux alarm clock on the node itself: it fires whether or not Kubernetes is healthy, and its logs are in `journalctl` where you can read them during an outage.

A timer is two small files:
- a **service** unit: *what* to run (`Type=oneshot` means "run once and finish", not "keep running");
- a **timer** unit with the same name: *when* to run it.

```ini infra/etcd/etcd-backup.timer, annotated
[Unit]
Description=etcd snapshot every 6 hours
[Timer]
# hour 00 and every 6 hours after it (00, 06, 12, 18), at minute 00
OnCalendar=00/6:00
# if the node was off at that time, run as soon as it boots
Persistent=true
[Install]
# start this timer at boot once it's enabled
WantedBy=timers.target
```

systemd only allows comments on their own lines, starting with `#`. A comment after a value on the same line becomes part of the value and breaks the setting.

This command prints when an `OnCalendar` value will next fire; use it whenever you write one:

```bash
systemd-analyze calendar '00/6:00'
```

#### Restoring a cluster with three etcd members (read, don't do)
On day 2 you restored one member. With three, the rule is: **every member gets restored from the same snapshot**, all at the same time, as if building a new committee from one photo. In outline:

1. Stop every API server (on all three nodes), and the controller managers and schedulers.
2. Copy the same snapshot file to all three nodes.
3. On each node, restore with *its own* name and peer URL, and the *same* member list:
   ```bash
   # on cp1 (cp2 and cp3: change --name and --initial-advertise-peer-urls to their own)
   sudo etcdutl snapshot restore snap.db --data-dir /var/lib/etcd-restore \
     --name cp1 --initial-advertise-peer-urls https://192.168.122.11:2380 \
     --initial-cluster cp1=https://192.168.122.11:2380,cp2=https://192.168.122.12:2380,cp3=https://192.168.122.13:2380 \
     --initial-cluster-token lab-restore
   ```
4. Point each node's `etcd.yaml` at the restored folder.
5. When all three etcd members are back and healthy, start the API servers, controller managers and schedulers.

What must be **the same** on every node: the snapshot, `--initial-cluster` and `--initial-cluster-token` (a label that stops members of different clusters joining each other by accident). What must **differ**: `--name` and `--initial-advertise-peer-urls`. Restoring only one member of three doesn't work: the other two would still have the "present" and the cluster would be inconsistent.

#### Words you just met

| Word | Plain meaning |
|---|---|
| systemd timer | A schedule, kept by systemd on the node, that starts a service unit |
| `Type=oneshot` | A service that runs once and exits, rather than staying up |
| `OnCalendar` | The timer setting that says when to fire |
| `--initial-cluster-token` | A shared label for the members of one etcd cluster |
| Prune | Delete old backups beyond a set number |

### Do
1. **Write the backup script and units in the repo.** The script backs up, checks the file, copies it to the host and prunes:
   ```bash infra/etcd/etcd-backup.sh
   #!/bin/bash
   # snapshot etcd on this control plane, check it, copy it off the node, keep the last 7
   set -euo pipefail
   source /etc/etcd-backup.env                       # the four ETCDCTL_* settings
   OUT=/var/backups/etcd/$(hostname)-$(date +%F-%H%M).db
   mkdir -p /var/backups/etcd
   etcdctl snapshot save "$OUT"
   etcdutl snapshot status "$OUT" -w table           # fails (and stops the script) if the file is bad
   cp "$OUT" /mnt/backups/                           # the NFS share on the host
   ls -1t /var/backups/etcd/*.db | tail -n +8 | xargs -r rm --
   ls -1t /mnt/backups/$(hostname)-*.db | tail -n +8 | xargs -r rm --
   ```
   ```ini infra/etcd/etcd-backup.service
   [Unit]
   Description=etcd snapshot
   [Service]
   Type=oneshot
   ExecStart=/usr/local/bin/etcd-backup.sh
   ```
   Then write `infra/etcd/etcd-backup.timer` from the annotated version in Learn. How to read the prune line: `ls -1t` lists newest first, `tail -n +8` keeps everything from the 8th line on (the old ones), and `xargs -r rm` deletes them, doing nothing if the list is empty.

2. **Export a backup folder from the host** to the VMs. On the Rocky host:
   ```bash
   sudo mkdir -p /srv/nfs/backups
   echo "/srv/nfs/backups 192.168.122.0/24(rw,sync,no_subtree_check,no_root_squash)" | sudo tee /etc/exports.d/backups.exports
   sudo systemctl enable --now nfs-server && sudo exportfs -rav
   sudo firewall-cmd --get-zone-of-interface=virbr0
   sudo firewall-cmd --permanent --zone=libvirt --add-service=nfs && sudo firewall-cmd --reload
   ```
   `exportfs -rav` should print a line with `exporting 192.168.122.0/24:/srv/nfs/backups`. The `--get-zone-of-interface` command tells you which firewalld zone the VM bridge is in, usually `libvirt`. If it prints a different zone, use that name in the next command instead. The VMs reach the host at 192.168.122.1.

3. **Mount it on `cp1`, install the files and run one backup now:**
   ```bash
   ssh lab@cp1 'sudo mkdir -p /mnt/backups &&
     echo "192.168.122.1:/srv/nfs/backups /mnt/backups nfs defaults,_netdev 0 0" | sudo tee -a /etc/fstab &&
     sudo systemctl daemon-reload && sudo mount /mnt/backups && df -h /mnt/backups'
   scp infra/etcd/* lab@cp1:/tmp/
   ssh lab@cp1 'sudo install -m755 /tmp/etcd-backup.sh /usr/local/bin/ &&
     sudo install -m600 /tmp/etcd.env /etc/etcd-backup.env &&
     sudo cp /tmp/etcd-backup.{service,timer} /etc/systemd/system/ &&
     sudo systemctl daemon-reload && sudo systemctl enable --now etcd-backup.timer &&
     sudo systemctl start etcd-backup.service && systemctl list-timers etcd-backup.timer'
   ls -l /srv/nfs/backups
   ```
   `df` should show `192.168.122.1:/srv/nfs/backups` mounted on `/mnt/backups`; if `mount` hangs or says `access denied`, recheck the export and the firewall zone from step 2. `systemctl start etcd-backup.service` waits until the backup finishes. `list-timers` shows the timer with its `NEXT` run time (the next 00, 06, 12 or 18 o'clock). On the host, `ls` should show a file like `cp1-2026-12-17-1432.db` of a few MB. If not, read what went wrong:
   ```bash
   ssh lab@cp1 'sudo journalctl -u etcd-backup.service -n 30 --no-pager'
   ```

   One member's snapshot contains the whole cluster, so backing up from `cp1` alone is enough. Installing the timer on `cp2` too means backups continue if `cp1` is down.

4. **Break it on purpose: a corrupt backup.**
   ```bash
   ssh lab@cp1
   F=$(ls -t /var/backups/etcd/*.db | head -1)
   sudo cp $F /tmp/copy.db && sudo truncate -s 1000 /tmp/copy.db
   sudo etcdutl snapshot status /tmp/copy.db -w table; echo "exit code: $?"
   sudo rm /tmp/copy.db; exit
   ```
   Instead of the table you should get an error (the exact words vary by version; something about the file being invalid or failing to open the database) and a non-zero exit code. That's why the backup script runs `status` straight after `save`: with `set -e`, a bad file stops the script and the service shows as failed (check with `systemctl status etcd-backup.service`), instead of you discovering it on the day you need it.

5. **Timed task, exam phrasing (7 minutes, start a timer).** Do it without the env file, typing every flag:

   > On cluster lab-kubeadm, take a snapshot of the etcd instance running at https://127.0.0.1:2379 on cp1 and save it to /var/backups/etcd/exam.db, using the certificates in /etc/kubernetes/pki/etcd. Then verify the snapshot.

   Tip for the real exam: if you don't remember the certificate paths, they are written in `/etc/kubernetes/manifests/etcd.yaml` (`--trusted-ca-file`, `--cert-file`, `--key-file`). Worked answer below.

6. **Extend the build script with an HA mode.** Add `HA=1` to `infra/build-lab-kubeadm.sh` so that it also creates `lb1`, `cp2` and `cp3`, installs HAProxy, writes `cp.lab` pointing at `lb1` **from the start** (so no move is needed), and joins the extra control planes with `join-control-plane.sh`. Try it yourself first; the outline below shows one way. You don't have to destroy and rebuild today, but if you have an hour left, it's the best test there is.

7. **Add the backup timer to the build script's add-ons stage,** so a rebuilt `cp1` starts taking backups straight away instead of waiting for you to remember step 3. Paste this at the end of stage 7 (still above the final `echo`):
   ```bash Add to infra/build-lab-kubeadm.sh, at the end of stage 7
   # etcd backup timer on cp1, copying to the host's NFS share (week 9 Day 6)
   scp -q etcd/etcd-backup.{sh,service,timer} etcd/etcd.env lab@cp1:/tmp/
   ssh lab@cp1 'set -e
     sudo mkdir -p /mnt/backups
     grep -q " /mnt/backups " /etc/fstab ||
       echo "192.168.122.1:/srv/nfs/backups /mnt/backups nfs defaults,_netdev 0 0" | sudo tee -a /etc/fstab >/dev/null
     sudo systemctl daemon-reload
     mountpoint -q /mnt/backups || sudo mount /mnt/backups
     sudo install -m755 /tmp/etcd-backup.sh /usr/local/bin/
     sudo install -m600 /tmp/etcd.env /etc/etcd-backup.env
     sudo cp /tmp/etcd-backup.service /tmp/etcd-backup.timer /etc/systemd/system/
     sudo systemctl daemon-reload && sudo systemctl enable --now etcd-backup.timer'
   ```
   It's step 3 with two guards, so it stays safe to run twice: the `grep` adds the `fstab` line only if it isn't there, and `mountpoint -q` mounts only if nothing is mounted yet. The host side (the export from step 2 and its firewall rule) isn't in the script because the host isn't rebuilt; add those two commands to `infra/host-nfs.md`, beside the lab-k3s export from week 6. Run `bash -n infra/build-lab-kubeadm.sh` again: no output means no syntax errors.

8. **Write `notes/week-09.md`** (your restore steps, the failure timeline, the backup design and where the files go), then commit, push, open a pull request and merge it:
   ```bash
   git status            # no *.db files should be listed
   git add . && git commit -m "feat: etcd backup timer and HA build mode" && git push -u origin phase-03/week-09-etcd-ha
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Worked answer: the timed snapshot task
```bash
ssh lab@cp1
sudo etcdctl --endpoints=https://127.0.0.1:2379 \
  --cacert=/etc/kubernetes/pki/etcd/ca.crt \
  --cert=/etc/kubernetes/pki/etcd/server.crt \
  --key=/etc/kubernetes/pki/etcd/server.key \
  snapshot save /var/backups/etcd/exam.db
sudo etcdutl snapshot status /var/backups/etcd/exam.db -w table
```
Why each piece: `--endpoints` with `https://` (etcd only speaks TLS), the etcd CA to check etcd's certificate, a client certificate and key that etcd trusts, then `save`. `status` is the "verify" part: a table with a hash, revision, key count and size means the file is good. Common slips: `http://` instead of `https://`, the cluster CA (`/etc/kubernetes/pki/ca.crt`) instead of the etcd CA, and forgetting `sudo` (the keys are root-only).
:::

:::details Outline: an HA=1 mode for build-lab-kubeadm.sh
```bash
# near the top
HA=${HA:-0}
if [ "$HA" = 1 ]; then
  NODES="$NODES cp2:2:4096:40:12:control cp3:2:4096:40:13:control"
  # write a hosts file with cp.lab on lb1 from the start
  sed -e 's/^192.168.122.11 cp1 cp.lab/192.168.122.11 cp1/' \
      -e 's/^192.168.122.10 lb1$/192.168.122.10 lb1 cp.lab/' hosts > /tmp/hosts.ha
fi
# stage 1b (HA only): create lb1, install haproxy.cfg, haproxy_connect_any, firewall, start haproxy
# stage 2: push /tmp/hosts.ha instead of hosts when HA=1 (and to the host's /etc/hosts)
# stage 3: kubeadm init on cp1 as before (cp.lab already points at lb1, which forwards to cp1)
# stage 5b (HA only): ./join-control-plane.sh cp2 cp3, after the workers
# stage 7 (add-ons): unchanged, it runs once every node has joined
```
The order matters: HAProxy must be running before `kubeadm init`, because from that moment everything that uses `cp.lab` (the kubeconfigs `init` writes, `kubectl` on `cp1`, the joins) goes through `lb1`.
:::

### Check yourself

:::details Why back up etcd with a systemd timer rather than a Kubernetes CronJob?
A CronJob needs a working API server, scheduler and kubelet, which is exactly what may be broken when you need the backup. A systemd timer runs on the node regardless of the cluster's health.
:::

:::details In a three-member cluster, what must be the same and what must differ when you restore each member?
The same: the snapshot file, `--initial-cluster` (all three names and peer URLs) and `--initial-cluster-token`. Different: each member's `--name` and `--initial-advertise-peer-urls`.
:::

:::details Where do your snapshots live if `cp1`'s disk dies?
On the host, in `/srv/nfs/backups`, copied there by the backup script over NFS.
:::

:::details Why does the backup script run `etcdutl snapshot status` right after saving?
To catch a bad file immediately. With `set -e`, a failed check stops the script, the service shows as failed, and you know today instead of on the day you need the backup.
:::

Extra reading (optional): the Kubernetes page "Operating etcd clusters" (backing up and restoring) and the systemd.timer manual page.

Docs: etcd etcdrecovery systemdtimer
