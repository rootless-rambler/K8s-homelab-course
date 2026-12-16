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
The first two sessions use the single control plane you built in week 8, because restoring a one-member etcd is the exam-style task. From day 3 you add `lb1`, `cp2` and `cp3`; the host needs about 13 GB more RAM for them.

### Addresses this week
- `lb1` 192.168.122.10 runs HAProxy; `cp.lab` moves to this address on day 4.
- `cp2` 192.168.122.12 and `cp3` 192.168.122.13, each 2 vCPU and 4 GB, prepared with `infra/node-prep.sh control`.
- Keep the same Kubernetes minor (v1.36 in the examples) on all three control planes.

## Day 1: Meet etcd
Goal: Install the etcd tools that match your cluster, talk to etcd with its certificates, and see how Kubernetes stores objects.

### Learn (25 min)
- etcd is a consistent key-value store built on the Raft protocol. A cluster of members elects a leader; a write succeeds once a majority (quorum) has it. With 3 members you can lose 1, with 5 you can lose 2; with 2 you can lose none, which is why even numbers are pointless.
- Only `kube-apiserver` talks to etcd. Every object is stored under a key like `/registry/deployments/default/web`, as protobuf. Secrets are stored unencrypted unless you configure encryption at rest.
- kubeadm runs etcd as a static pod with its own CA in `/etc/kubernetes/pki/etcd/`. Clients must present a certificate signed by that CA, so every `etcdctl` command needs `--cacert`, `--cert` and `--key`.
- `etcdctl` is the client (snapshot save, member list, health). `etcdutl` is the offline tool that works on data files directly (snapshot status, restore). Older guides restore with `etcdctl snapshot restore`; etcd 3.6 removed `snapshot status` and `snapshot restore` from `etcdctl`, so use `etcdutl` for both.
- **How to learn this:**
  - **Anchor:** etcd is the cluster's only state, guarded by TLS client certificates. Whoever can read it can read every Secret.
  - **Inspect or break:** Run `etcdctl endpoint health` with and without the environment file and read the TLS error. List the key prefixes with `--keys-only`, then read a Secret straight from etcd.
  - **Recall check:** Write the four `etcdctl` connection settings and their file paths from memory.
  - **Log it:** Log any certificate or endpoint mistake in `notes/mistakes.md`.
  - **Next:** Day 2 uses this connection to take and restore a snapshot.
- **Read more:** [Operating etcd clusters: etcdctl and etcdutl](https://kubernetes.io/docs/tasks/administer-cluster/configure-upgrade-etcd/#understanding-etcdctl-and-etcdutl); [Encrypting confidential data at rest](https://kubernetes.io/docs/tasks/administer-cluster/encrypt-data/)
- **Tutorial (optional):** [Operating etcd clusters for Kubernetes](https://kubernetes.io/docs/tasks/administer-cluster/configure-upgrade-etcd/). Go to: Understanding etcdctl and etcdutl. Why: how the two etcd tools differ, and the TLS flags a Kubernetes etcd needs. About 15 min.

### Do
1. Start the branch and find the etcd version your cluster runs:
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-03/week-09-etcd-ha
   kubectl config use-context lab-kubeadm
   kubectl -n kube-system get pod etcd-cp1 -o jsonpath='{.spec.containers[0].image}{"\n"}'
   ```
2. Install matching `etcdctl` and `etcdutl` on `cp1` from the etcd release tarball (an image tag `3.6.x-0` means etcd `v3.6.x`):
   ```bash
   ssh lab@cp1
   ETCD_VER=v3.6.0      # set to the version from step 1
   curl -sL https://github.com/etcd-io/etcd/releases/download/${ETCD_VER}/etcd-${ETCD_VER}-linux-amd64.tar.gz | tar xz -C /tmp
   sudo install /tmp/etcd-${ETCD_VER}-linux-amd64/{etcdctl,etcdutl} /usr/local/bin/
   etcdctl version; etcdutl version
   ```
3. Save the connection flags in an environment file so commands stay short, then ask etcd about itself:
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
4. Look at how Kubernetes keys are laid out, without dumping values:
   ```bash
   sudo -E etcdctl get /registry --prefix --keys-only | head -30
   sudo -E etcdctl get /registry --prefix --keys-only | cut -d/ -f3 | sort | uniq -c | sort -rn | head
   ```
5. See for yourself that a Secret's value is readable in etcd:
   ```bash
   kubectl create secret generic etcd-demo --from-literal=password=visible-in-etcd
   sudo -E etcdctl get /registry/secrets/default/etcd-demo | strings | grep visible
   kubectl delete secret etcd-demo
   ```
   Note in `notes/week-09.md` that encryption at rest (an `EncryptionConfiguration` passed to the API server) is what fixes this, and read the docs page for it.
6. Break it on purpose: run `sudo etcdctl endpoint health` without the environment file or flags. Read the TLS error, so you recognise it in the exam.
7. Commit the env file template (it contains paths, not secrets) to `infra/etcd/etcd.env`: `git add infra && git commit -m "feat: etcdctl environment for lab-kubeadm"`.

:::details Stuck? Reference for etcdctl flags and encryption at rest
```bash
sudo etcdctl --endpoints=https://127.0.0.1:2379 \
  --cacert=/etc/kubernetes/pki/etcd/ca.crt \
  --cert=/etc/kubernetes/pki/etcd/server.crt \
  --key=/etc/kubernetes/pki/etcd/server.key member list -w table
```
```yaml
apiVersion: apiserver.config.k8s.io/v1
kind: EncryptionConfiguration
resources:
  - resources: [secrets]
    providers:
      - aescbc:
          keys:
            - name: key1
              secret: <base64 of 32 random bytes>
      - identity: {}
```
The API server reads that file through `--encryption-provider-config`. After enabling it, existing Secrets stay readable until rewritten (`kubectl get secrets -A -o json | kubectl replace -f -`).
:::

### Check yourself
- How many members can fail in a 5-member etcd cluster before writes stop?
- Which three flags does every `etcdctl` command need on a kubeadm cluster, and where do the files live?
- Which component is the only client of etcd?

Docs: etcd etcdio encrypt

## Day 2: Snapshot and restore
Goal: Take a snapshot, change the cluster, restore the snapshot, and prove the cluster went back in time.

### Learn (25 min)
- `etcdctl snapshot save` takes a consistent point-in-time copy of the whole keyspace from a live member. `etcdutl snapshot status` checks it (hash, revision, key count, size).
- `etcdutl snapshot restore` builds a fresh data directory from a snapshot, with new cluster metadata. You then point etcd at that directory. You never restore into the live data directory.
- On a kubeadm cluster the data directory is a `hostPath` in `/etc/kubernetes/manifests/etcd.yaml` (`/var/lib/etcd`). Changing the `hostPath` to the restored directory and saving the file makes the kubelet restart etcd on the restored data.
- Stop the API server while you swap the data, so nothing writes to the old etcd halfway through. Moving its manifest out of the folder stops it; moving it back starts it.
- Everything created after the snapshot is gone after the restore, including Pods that are still running on nodes. Controllers then reconcile reality against the restored state.
- **How to learn this:**
  - **Anchor:** A snapshot is a point in time. A restore is time travel: everything after it is gone, and you restore into a new data directory.
  - **Inspect or break:** Do the restore with the wrong `hostPath` and then a missing one, and watch what etcd does. Check `crictl ps` on the worker for leftover pods.
  - **Recall check:** Recite the restore steps: stop the API server, `etcdutl snapshot restore`, change the `hostPath`, start the API server.
  - **Log it:** Log the exact step you missed in `notes/mistakes.md`. Put the procedure in `drills/etcd/restore.md` and the worked answer in `drills/solutions/etcd/restore.md`.
  - **Next:** Day 3 starts the move to three control planes, so tomorrow's load balancer matters.
- **Read more:** [Backing up an etcd cluster](https://kubernetes.io/docs/tasks/administer-cluster/configure-upgrade-etcd/#backing-up-an-etcd-cluster); [Restoring an etcd cluster](https://kubernetes.io/docs/tasks/administer-cluster/configure-upgrade-etcd/#restoring-an-etcd-cluster)
- **Tutorial (optional):** [Disaster recovery | etcd](https://etcd.io/docs/v3.6/op-guide/recovery/). Go to: Snapshotting the keyspace, then Restoring a cluster. Why: the etcd project's own snapshot and restore steps, with an end-to-end example. About 20 min.

### Do
1. Create a marker, take a snapshot, then create a second marker:
   ```bash
   kubectl create deploy before --image=nginx:stable
   ssh lab@cp1
   source ~/etcd.env
   sudo mkdir -p /var/backups/etcd
   sudo -E etcdctl snapshot save /var/backups/etcd/snap-$(date +%F-%H%M).db
   sudo etcdutl snapshot status /var/backups/etcd/snap-*.db -w table
   exit
   kubectl create deploy after --image=nginx:stable
   kubectl get deploy
   ```
2. Restore on `cp1`. Stop the API server first, restore into a new directory, point etcd at it, then start the API server again:
   ```bash
   ssh lab@cp1
   SNAP=$(ls -t /var/backups/etcd/snap-*.db | head -1)
   sudo mv /etc/kubernetes/manifests/kube-apiserver.yaml /root/
   sudo etcdutl snapshot restore $SNAP --data-dir /var/lib/etcd-restore
   sudo sed -i 's#path: /var/lib/etcd$#path: /var/lib/etcd-restore#' /etc/kubernetes/manifests/etcd.yaml
   sudo grep -n -A1 'hostPath' /etc/kubernetes/manifests/etcd.yaml
   sudo watch crictl ps --name etcd        # wait for a new etcd container, then Ctrl+C
   sudo mv /root/kube-apiserver.yaml /etc/kubernetes/manifests/
   ```
3. Wait for the API server, then check the result and restart the components that cache cluster state:
   ```bash
   kubectl get deploy               # "before" exists, "after" is gone
   kubectl -n kube-system delete pod -l component=kube-controller-manager
   kubectl -n kube-system delete pod -l component=kube-scheduler
   kubectl get nodes; kubectl get pods -A | grep -v Running
   ```
4. Find the leftover pods from `after`: its containers may still be running on a worker even though the API no longer knows about them. Check with `ssh lab@worker1 'sudo crictl ps | grep after'` and watch the kubelet remove them.
5. Break it on purpose: repeat the restore but leave the `hostPath` pointing at `/var/lib/etcd`. Nothing changes. Then point it at a directory that doesn't exist yet and see what etcd does (it starts empty and the cluster forgets everything). Restore properly afterwards and move the data directory back to a tidy path if you like.
6. Write the task in `drills/etcd/restore.md` (setup, task, check, budget 10 minutes) and your worked procedure in `drills/solutions/etcd/restore.md`, and commit: `git add drills && git commit -m "drill: etcd snapshot and restore procedure"`.

:::note
On a multi-member cluster, a restore must be done on every member with the same snapshot and matching `--name`, `--initial-cluster` and `--initial-advertise-peer-urls` flags. That's why you practise restores on one member; on day 6 you'll read the full multi-member procedure.
:::

:::details Stuck? Reference restore procedure (single member)
```bash
SNAP=/var/backups/etcd/snap-YYYY-MM-DD-HHMM.db
sudo etcdutl snapshot status $SNAP -w table                 # check it first
sudo mv /etc/kubernetes/manifests/kube-apiserver.yaml /root/    # stop writers
sudo etcdutl snapshot restore $SNAP --data-dir /var/lib/etcd-restore
sudo sed -i 's#path: /var/lib/etcd$#path: /var/lib/etcd-restore#' /etc/kubernetes/manifests/etcd.yaml
sudo crictl ps --name etcd                                  # new container running
sudo mv /root/kube-apiserver.yaml /etc/kubernetes/manifests/    # start the API server
kubectl get deploy                                          # marker "before" present, "after" gone
```
Only the etcd volume named `etcd-data` should change; leave `etcd-certs` alone. Save this as `drills/solutions/etcd/restore.md`.
:::

### Check yourself
- Why restore into a new directory rather than over `/var/lib/etcd`?
- Why move the API server manifest out during the restore?
- After the restore, a pod from `after` is still running on a worker. Why, and what happens next?

Docs: etcd etcdrecovery etcdutlref

## Day 3: A load balancer for the API
Goal: An HAProxy VM that health-checks API servers and forwards TCP 6443 to them, with SELinux enforcing.

### Learn (20 min)
- With several control planes, clients need one address that keeps working when any API server is down. A TCP load balancer in front of port 6443 does that. TLS passes straight through it, so the certificates still need the load balancer's name in their SANs: that's the `cp.lab` you set as `controlPlaneEndpoint`.
- HAProxy checks each backend with `GET /healthz` over TLS and stops sending traffic to any that fail. The `/healthz` endpoint is readable without credentials.
- On Rocky, SELinux confines HAProxy to its usual ports. The `haproxy_connect_any` boolean lets it bind and connect to other ports such as 6443.
- In production you'd run two load balancers with a floating IP (keepalived). One is enough to learn the pattern.
- **How to learn this:**
  - **Anchor:** A TCP load balancer in front of port 6443 gives clients one stable name. TLS passes straight through, so the certificate must already contain that name.
  - **Inspect or break:** Turn `haproxy_connect_any` off and read the AVC denial with `ausearch`. Stop the only backend and watch the stats page mark it down.
  - **Recall check:** Say why HAProxy can forward TLS it cannot read, and which field in the certificate makes that work.
  - **Log it:** Log the SELinux or firewalld rule you needed in `notes/mistakes.md`.
  - **Next:** Day 4 points `cp.lab` at this load balancer and adds two control planes.
- **Read more:** [Options for highly available topology: load balancer](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/high-availability/#create-load-balancer-for-kube-apiserver); [kubeadm HA considerations](https://github.com/kubernetes/kubeadm/blob/main/docs/ha-considerations.md)
- **Tutorial (optional):** [Creating Highly Available Clusters with kubeadm](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/high-availability/). Go to: Create load balancer for kube-apiserver. Why: the official requirements for the API endpoint in front of several control planes. About 10 min.

### Do
1. Create the VM and add it to every node's hosts file (the `lb1` line is already in `infra/hosts`):
   ```bash
   infra/create-vm.sh lb1 1 1024 10 10
   sleep 60; ssh -o StrictHostKeyChecking=accept-new lab@lb1 'cloud-init status --wait'
   scp infra/hosts lab@lb1:/tmp/ && ssh lab@lb1 'cat /tmp/hosts | sudo tee -a /etc/hosts >/dev/null'
   ```
2. Write the HAProxy config in the repo:
   ```text infra/haproxy/haproxy.cfg
   global
       log /dev/log local0
       maxconn 2000

   defaults
       log global
       mode tcp
       option tcplog
       timeout connect 5s
       timeout client 1h
       timeout server 1h

   frontend k8s-api
       bind *:6443
       default_backend k8s-api

   backend k8s-api
       option httpchk GET /healthz
       http-check expect status 200
       balance roundrobin
       default-server inter 5s fall 3 rise 2 check-ssl verify none
       server cp1 192.168.122.11:6443 check
       server cp2 192.168.122.12:6443 check
       server cp3 192.168.122.13:6443 check

   listen stats
       mode http
       bind *:8404
       stats enable
       stats uri /stats
   ```
3. Install and start it, with SELinux and firewalld set up properly:
   ```bash
   scp infra/haproxy/haproxy.cfg lab@lb1:/tmp/
   ssh lab@lb1
   sudo dnf install -y haproxy
   sudo cp /tmp/haproxy.cfg /etc/haproxy/haproxy.cfg
   sudo haproxy -c -f /etc/haproxy/haproxy.cfg
   sudo setsebool -P haproxy_connect_any 1
   sudo firewall-cmd --permanent --add-port=6443/tcp --add-port=8404/tcp && sudo firewall-cmd --reload
   sudo systemctl enable --now haproxy
   ```
4. Test it from the host before you move any traffic to it. Only `cp1` should be up; the others are down until tomorrow:
   ```bash
   curl -sk https://192.168.122.10:6443/healthz; echo
   curl -s http://192.168.122.10:8404/stats | grep -o 'cp[123],[^,]*,[^,]*' | head
   ```
5. Break it on purpose: turn `haproxy_connect_any` off, restart HAProxy, and find the denial with `sudo ausearch -m avc -ts recent | tail`. Turn it back on.
6. Commit: `git add infra && git commit -m "feat: haproxy load balancer for the API"`.

:::details Stuck? Reference diagnosis for the load balancer
```bash
sudo haproxy -c -f /etc/haproxy/haproxy.cfg          # config syntax
sudo ss -ltnp | grep -E '6443|8404'                  # is it listening?
getsebool haproxy_connect_any                        # on
sudo ausearch -m avc -ts recent | tail               # denials when it is off
sudo firewall-cmd --list-ports                       # 6443/tcp and 8404/tcp
curl -sk https://192.168.122.10:6443/healthz; echo   # ok once a backend is up
```
With `haproxy_connect_any` off, HAProxy starts but can't connect to the backends on 6443, so the check logs show `L4CON` or `Permission denied` and the AVC lists `name_connect`.
:::

### Check yourself
- Why can HAProxy forward TLS it can't decrypt, and what must the API server's certificate contain?
- What does HAProxy do when a backend's `/healthz` fails three times?
- Which SELinux boolean did you need, and how did you prove it?

Docs: ha haconsider

## Day 4: Three control planes
Goal: Move `cp.lab` to the load balancer, join `cp2` and `cp3` as control planes, and see a three-member etcd.

### Learn (25 min)
- kubeadm's default HA layout is "stacked": each control plane node runs its own API server, scheduler, controller manager and an etcd member. The alternative, external etcd, puts etcd on separate machines.
- A new control plane needs the cluster's CA keys and service-account keys. `kubeadm init phase upload-certs --upload-certs` encrypts them into a Secret in the cluster for two hours and prints a certificate key; `kubeadm join --control-plane --certificate-key` downloads and decrypts them.
- Only one scheduler and one controller manager are active at a time. They elect a leader through Lease objects in `kube-system`; the others stand by.
- Every kubeconfig and kubelet in the cluster uses `cp.lab`, so changing what that name resolves to moves all clients to the load balancer without touching a single config file.
- **How to learn this:**
  - **Anchor:** Stacked HA means each control plane node runs its own etcd member. A joining control plane needs the cluster's CA keys, delivered through `upload-certs`.
  - **Inspect or break:** Compare `etcdctl member list` with `kubectl get nodes`, and read the two Lease holders. Let the certificate key expire (or reuse a stale one) and read the join error.
  - **Recall check:** Without notes, write the control plane join command and say what each of its three secrets proves.
  - **Log it:** Log any join failure and its cause in `notes/mistakes.md`.
  - **Next:** Day 5 kills these nodes, so know which state is held where.
- **Read more:** [Stacked control plane and etcd nodes](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/high-availability/#stacked-control-plane-and-etcd-nodes); [Leases and leader election](https://kubernetes.io/docs/concepts/architecture/leases/)
- **Tutorial (optional):** [Creating Highly Available Clusters with kubeadm](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/high-availability/). Go to: Stacked control plane and etcd nodes, then Steps for the rest of the control plane nodes. Why: the official join steps for extra control planes, including the certificate key. About 20 min.

### Do
1. Create and prepare the two new control plane VMs:
   ```bash
   infra/create-vm.sh cp2 2 4096 40 12
   infra/create-vm.sh cp3 2 4096 40 13
   sleep 90
   for h in cp2 cp3; do
     ssh -o StrictHostKeyChecking=accept-new lab@$h 'cloud-init status --wait >/dev/null'
     scp infra/hosts infra/node-prep.sh lab@$h:/tmp/
     ssh lab@$h 'cat /tmp/hosts | sudo tee -a /etc/hosts >/dev/null && sudo K8S_MINOR=v1.36 bash /tmp/node-prep.sh control'
   done
   ```
2. Move `cp.lab` to the load balancer everywhere: in `infra/hosts`, on the host, and on every VM:
   ```bash
   sed -i -e 's/^192.168.122.11 cp1 cp.lab/192.168.122.11 cp1/' -e 's/^192.168.122.10 lb1$/192.168.122.10 lb1 cp.lab/' infra/hosts
   cat infra/hosts
   for h in localhost cp1 cp2 cp3 worker1 worker2 lb1; do
     if [ $h = localhost ]; then sudo sed -i -e 's/ cp1 cp.lab/ cp1/' -e 's/ lb1$/ lb1 cp.lab/' /etc/hosts
     else ssh lab@$h "sudo sed -i -e 's/ cp1 cp.lab/ cp1/' -e 's/ lb1\$/ lb1 cp.lab/' /etc/hosts"; fi
   done
   getent hosts cp.lab; kubectl get nodes      # now goes through HAProxy
   ```
3. Upload the certificates and build a control plane join command on `cp1`:
   ```bash
   KEY=$(ssh lab@cp1 'sudo kubeadm init phase upload-certs --upload-certs 2>/dev/null | tail -1')
   JOIN=$(ssh lab@cp1 'sudo kubeadm token create --print-join-command')
   echo "$JOIN --control-plane --certificate-key <hidden>"
   for h in cp2 cp3; do ssh lab@$h "sudo $JOIN --control-plane --certificate-key $KEY"; done
   ```
4. Give the new nodes a kubeconfig and check the result:
   ```bash
   for h in cp2 cp3; do ssh lab@$h 'mkdir -p ~/.kube && sudo cp /etc/kubernetes/admin.conf ~/.kube/config && sudo chown $(id -u):$(id -g) ~/.kube/config'; done
   kubectl get nodes
   kubectl -n kube-system get pods -l tier=control-plane -o wide
   ssh lab@cp1 'source ~/etcd.env; sudo -E etcdctl member list -w table'
   kubectl -n kube-system get lease kube-scheduler kube-controller-manager -o custom-columns=NAME:.metadata.name,HOLDER:.spec.holderIdentity
   ```
5. Check HAProxy now sees all three backends up: `curl -s http://lb1:8404/stats | grep -c ',UP,'`.
6. Break it on purpose: when you reach `cp3` in step 3, first run the join with one character of the certificate key changed and read the error, then use the right key.
7. Commit the updated hosts file and a helper `infra/join-control-plane.sh` that wraps step 3: `git add infra && git commit -m "feat: three control planes behind haproxy"`.

:::details Stuck? Reference for the control plane join
```bash
# certificate key expired (2 hours) or lost
ssh lab@cp1 'sudo kubeadm init phase upload-certs --upload-certs' | tail -1
# fresh token and CA hash
ssh lab@cp1 'sudo kubeadm token create --print-join-command'
# the full shape
sudo kubeadm join cp.lab:6443 --token T --discovery-token-ca-cert-hash sha256:H \
  --control-plane --certificate-key K
# a node that failed to join half way
sudo kubeadm reset -f
# and remove its stale etcd member from a surviving control plane
sudo -E etcdctl member list -w table; sudo -E etcdctl member remove <ID>
```
With three control planes, `kubectl -n kube-system get lease kube-scheduler kube-controller-manager` shows one holder each. The other two replicas wait.
:::

### Check yourself
- What does `upload-certs` put in the cluster, and for how long?
- How many schedulers are running, and how many are actually scheduling?
- Why did no kubeconfig need editing when you moved `cp.lab`?

Docs: ha kjoin leases

## Day 5: Pull nodes out from under it
Goal: Kill control plane nodes one and two at a time, watch what keeps working and what stops, and bring the cluster back.

### Learn (20 min)
- With three etcd members, one can fail and writes continue. With two down, etcd loses quorum: it refuses writes and linearizable reads, so the API server can't serve most requests even though its process is running.
- Workloads already running on the workers keep running without the control plane. Nothing new gets scheduled and nothing self-heals until the control plane returns.
- The node controller marks a node `NotReady` about 50 seconds after its kubelet stops reporting (the controller manager's `--node-monitor-grace-period` default), then adds the `unreachable` taint; pods on it are evicted after their `tolerationSeconds` (300 by default).
- Scheduler and controller manager leadership moves to a surviving node when the leader's lease expires.
- **How to learn this:**
  - **Anchor:** Quorum is a majority of members. Without it etcd stops accepting writes, but pods already running on workers carry on.
  - **Inspect or break:** Predict, then kill: one control plane, then two. Write the prediction first and compare it with what `kubectl`, `etcdctl endpoint health --cluster` and a pod IP curl show.
  - **Recall check:** State from memory how many members a 3-member and a 5-member etcd tolerate losing, and why a 2-member cluster is worse than one.
  - **Log it:** Log each wrong prediction in `notes/mistakes.md`.
  - **Next:** Day 6 makes sure you never need this recovery by backing etcd up on a schedule.
- **Read more:** [etcd failure modes](https://etcd.io/docs/v3.6/op-guide/failures/); [Node controller and heartbeats](https://kubernetes.io/docs/concepts/architecture/nodes/#node-controller)

### Do
1. Watch from the host in a second terminal: `watch -n2 'kubectl get nodes; kubectl -n kube-system get lease kube-scheduler -o jsonpath="{.spec.holderIdentity}"'`.
2. Kill one control plane hard, then use the cluster normally:
   ```bash
   sudo virsh destroy cp2
   kubectl create deploy ha-test --image=nginx:stable --replicas=4
   kubectl get pods -o wide
   ssh lab@cp1 'source ~/etcd.env; sudo -E etcdctl endpoint status --cluster -w table'
   curl -s http://lb1:8404/stats | grep -o 'cp2,[^,]*,[^,]*'
   ```
3. Predict before you act: with two of three control planes down, will `kubectl get pods` work? Write your prediction down, then destroy a second one with `sudo virsh destroy cp3` and check.
4. Observe quorum loss: `kubectl get nodes` times out or errors, `etcdctl endpoint health` on the survivor reports it unhealthy, and the pods on the workers still answer: `ssh lab@worker1 'curl -s -o /dev/null -w "%{http_code}\n" http://<a pod IP>'`.
5. Bring the nodes back and watch recovery: `sudo virsh start cp2; sudo virsh start cp3`. Time how long until `kubectl get nodes` shows all Ready.
6. Write the timeline (what failed when, what recovered when) in `notes/week-09.md`, and commit: `git add notes && git commit -m "notes: control plane failure tests"`.

:::details Stuck? What you should have seen
```text
1 of 3 control planes down:  kubectl works, writes work, HAProxy marks the node DOWN, a lease may move
2 of 3 down:                kubectl hangs or errors, etcd has no quorum, running pods keep answering
all back up:                nodes Ready again once etcd re-forms and the API servers reconnect
```
```bash
ssh lab@cp1 'sudo -E etcdctl endpoint health --cluster'     # surviving member reports unhealthy
ssh lab@worker1 'curl -s -o /dev/null -w "%{http_code}\n" http://<pod IP>'   # still 200
```
Dead worker pods are recreated after the `node.kubernetes.io/unreachable` toleration of 300 seconds expires, plus the roughly 50 seconds before the node is marked `NotReady`.
:::

### Check yourself
- With two of three control planes down, why do running pods keep serving traffic?
- Why does the API server stop answering when its own process is fine?
- How long until a dead worker's pods are recreated elsewhere, and which setting controls it?

Docs: ha etcdfail nodes

## Day 6 (weekend): Scheduled backups, timed restore and a one-command HA build
Goal: Snapshot etcd on a schedule to the host, rehearse the backup task against the clock, and extend the build script so lab-kubeadm comes up as HA in one go. Allow about 3 hours.

### Learn (15 min)
- A backup you don't copy off the node is not a backup. Snapshots go to the NFS share on the host (or `scp` to it), with a date in the name and old ones pruned.
- A systemd timer on the node is simpler and more transparent than a CronJob for this, because it doesn't depend on the cluster being healthy to back the cluster up.
- Read the multi-member restore procedure in the etcd and Kubernetes docs now, so you know its shape: stop every API server, restore the same snapshot on each member with its own name and peer URL, start etcd everywhere, then the API servers.
- **How to learn this:**
  - **Anchor:** A backup is only real if it is off the node, dated, pruned and restored at least once.
  - **Inspect or break:** Truncate a copy of a snapshot with `truncate -s 1000` and run `etcdutl snapshot status` on it. A corrupt backup is better found today.
  - **Recall check:** Do the 7-minute snapshot task with every flag typed from memory, and no environment file.
  - **Log it:** Log the flag you mistyped in `notes/mistakes.md`.
  - **Next:** Week 10 upgrades this HA cluster, and the first step is a fresh snapshot.
- **Read more:** [Backing up an etcd cluster](https://kubernetes.io/docs/tasks/administer-cluster/configure-upgrade-etcd/#backing-up-an-etcd-cluster); [systemd.timer](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html)

### Do
1. Write a backup script and systemd units in the repo:
   ```bash infra/etcd/etcd-backup.sh
   #!/bin/bash
   # snapshot etcd on this control plane and keep the last 7
   set -euo pipefail
   source /etc/etcd-backup.env
   OUT=/var/backups/etcd/$(hostname)-$(date +%F-%H%M).db
   etcdctl snapshot save "$OUT"
   etcdutl snapshot status "$OUT" -w table
   ls -1t /var/backups/etcd/*.db | tail -n +8 | xargs -r rm --
   ```
   ```ini infra/etcd/etcd-backup.service
   [Unit]
   Description=etcd snapshot
   [Service]
   Type=oneshot
   ExecStart=/usr/local/bin/etcd-backup.sh
   ```
   ```ini infra/etcd/etcd-backup.timer
   [Unit]
   Description=etcd snapshot every 6 hours
   [Timer]
   OnCalendar=00/6:00
   Persistent=true
   [Install]
   WantedBy=timers.target
   ```
2. Install them on `cp1`, using the env file from day 1 as `/etc/etcd-backup.env`, and run one backup now:
   ```bash
   scp infra/etcd/* lab@cp1:/tmp/
   ssh lab@cp1 'sudo install -m755 /tmp/etcd-backup.sh /usr/local/bin/ &&
     sudo install -m600 /tmp/etcd.env /etc/etcd-backup.env &&
     sudo cp /tmp/etcd-backup.{service,timer} /etc/systemd/system/ &&
     sudo systemctl daemon-reload && sudo systemctl enable --now etcd-backup.timer &&
     sudo systemctl start etcd-backup.service && systemctl list-timers etcd-backup.timer'
   ```
3. Copy snapshots off the node: add an `scp` (or an NFS mount of `/srv/nfs/backups` from the host) to the script, and confirm a file lands on the host.
4. Timed task, exam phrasing (7 min): "On cluster lab-kubeadm, take a snapshot of the etcd instance running at https://127.0.0.1:2379 on cp1 and save it to /var/backups/etcd/exam.db, using the certificates in /etc/kubernetes/pki/etcd. Then verify the snapshot." Do it without the env file.
5. Extend `infra/build-lab-kubeadm.sh` with an `HA=1` mode that also creates `lb1`, `cp2` and `cp3`, installs HAProxy, writes `cp.lab` pointing at `lb1` from the start, and joins the extra control planes.
6. Break it on purpose: copy a snapshot, cut it with `truncate -s 1000 copy.db`, and run `etcdutl snapshot status copy.db`. Read the error, then delete the copy. A backup you haven't checked is a guess.
7. Write `notes/week-09.md` (restore steps, failure timeline, backup design), commit, push, open a pull request with what you learned, and merge it:
   ```bash
   git add . && git commit -m "feat: etcd backup timer and HA build mode" && git push -u origin phase-03/week-09-etcd-ha
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Stuck? Reference solution for the timed task
```bash
ssh lab@cp1
sudo etcdctl --endpoints=https://127.0.0.1:2379 \
  --cacert=/etc/kubernetes/pki/etcd/ca.crt \
  --cert=/etc/kubernetes/pki/etcd/server.crt \
  --key=/etc/kubernetes/pki/etcd/server.key \
  snapshot save /var/backups/etcd/exam.db
sudo etcdutl snapshot status /var/backups/etcd/exam.db -w table
```
:::

### Check yourself
- Why back up etcd with a systemd timer rather than a Kubernetes CronJob?
- In a three-member cluster, what must be the same and what must differ when you restore each member?
- Where do your snapshots live if `cp1`'s disk dies?

Docs: etcd etcdrecovery systemdtimer
