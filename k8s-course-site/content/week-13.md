---
week: 13
phase: 4
title: Speed
short: Speed
cluster: lab-kubeadm and lab-k3s
branch: phase-04/week-13-speed
summary: Set up the exam shell habits: aliases, completion, an exported `$do` variable and your editor settings. Practise finding things quickly in the kubernetes.io docs search. Redo your weakest drills from phases 2 and 3.
lede: You know the material. This week turns it into speed: a shell set up in two minutes, docs you can find in seconds, and four timed task sets in exam phrasing across both clusters, finishing with a full two-hour mock.
links: tips qref kdocs cka
---
This week is not about learning new Kubernetes. You already know the material from phases 1 to 3. This week teaches a different skill: **doing it fast, reading a task correctly, and checking your own work**, because the CKA exam is a two-hour typing test with a Kubernetes cluster at the other end of it.

Each day below teaches one habit, shows you a worked answer for every task, and explains *why* the answer works, so a task you miss is a lesson and not just a red mark. Every task starts with a `use-context` line, because the exam runs on several clusters. For the longer sets you can use the CKA practice timer on the phase 4 page: press Next task as you finish each one, and anything over about 7 minutes turns pink.

:::note
**Outside reading this week:** practising the kubernetes.io docs search is part of the skill (Day 5), and Day 6 has you check the Linux Foundation's exam pages. Nothing else needs another website. Exam rules, prices and the exam's Kubernetes version change, so wherever this week quotes them, **check the current Linux Foundation pages** before relying on them.
:::

### How to use a set
1. Read the **Learn** section first. It teaches the technique the tasks need.
2. Do the tasks with the timer running, using only `kubectl`, the terminal and the kubernetes.io docs. Do not open the solution first.
3. Then open the worked solutions. Even if you passed a task, read *why* the answer works, since there is often a faster way.
4. Log every miss and slow task in `notes/mistakes.md`, with the faster way.

### This week's git habit
- Today's branch is `phase-04/week-13-speed`, created on Day 1.
- Every day ends with a commit, for example `drill: exam set A workloads`.
- Keep tasks in `drills/exam/` and your answers in `drills/solutions/exam/`, so you can redo them later.
- Day 6 ends with a push, a pull request and a merge.

## Day 1: Exam shell setup and workload tasks
Goal: Set up your shell from memory in under two minutes, then finish a workloads task set inside its budget.

:::note
**Outside reading needed today: none.** Everything you need is on this page. Optionally keep the kubectl quick reference open in a browser tab (link at the bottom), because finding things in it quickly is part of the skill.
:::

### Learn (20 min)

#### The problem: typing is the bottleneck
In the exam you have 2 hours for roughly 15 to 20 tasks, which is about 6 to 8 minutes each. You know what a Deployment is. What loses you points is typing 40 lines of YAML with one wrong indent, or forgetting a long flag. So the plan is simple: **let `kubectl` write the boring parts for you, and only type the one or two fields the task actually asks for.**

An everyday comparison: a good cook does not weigh flour for every pancake. They have a pre-measured jar, labelled, at hand. Your shell setup is that jar. It breaks down in one way: a cook can leave the jar on the shelf for years, but you must rebuild yours at the start of every exam (and every practice set), because the exam shell starts blank. So it must be short enough to type from memory.

#### The setup, line by line
```bash Exam shell setup, with what each line does
alias k=kubectl                                  # k instead of kubectl (the exam hosts usually have this already; check with: type k)
source <(kubectl completion bash)                # TAB completes resource names and flags
complete -o default -F __start_kubectl k         # make TAB completion work for the short name k too
export do="--dry-run=client -o yaml"             # "print the YAML, don't create anything"
export now="--force --grace-period=0"            # "delete immediately, don't wait 30 seconds"
printf 'set expandtab tabstop=2 shiftwidth=2 autoindent number\n' >> ~/.vimrc   # vim settings for YAML
```
- `$do` is a shell variable. When you type `k run web --image=nginx $do`, the shell swaps `$do` for `--dry-run=client -o yaml` before `kubectl` sees it. `--dry-run=client` means "do everything except actually send it to the cluster", and `-o yaml` means "print it as YAML". Together: a ready-made skeleton to save to a file and edit.
- `$now` is for deleting stuck pods fast: `k delete pod stuck $now`. Never use it on something you need to shut down cleanly (a database), because it skips the polite goodbye.
- The vim line matters more than it looks. YAML forbids tab characters and cares about indentation. `expandtab` turns a Tab press into spaces, `tabstop=2 shiftwidth=2` makes that two spaces, and `autoindent` keeps the indent of the previous line when you press Enter. `number` shows line numbers, so an error message that says "line 14" is easy to find.

#### Contexts: which cluster am I talking to?
A **context** is a saved choice of "cluster + user + default namespace" in your kubeconfig. The exam uses several clusters, and each task begins with a line like this:

```bash
kubectl config use-context NAME
```

Run it **first, every time**. Excellent work on the wrong cluster scores zero. For a task that lives in one namespace you can also set a default namespace, so you need not type `-n apps` everywhere:

```bash
k config set-context --current --namespace=apps
```

The trap: that setting sticks, so the next task starts in the wrong namespace. Either reset it with `k config set-context --current --namespace=default` or just type `-n` and avoid the trap.

#### How to read a task
Before typing, read the whole task once and pull out four things: **context** (which cluster), **namespace** (where), **names** (exact spelling of every object, image and tag) and **the check** (how you will prove it works). Marks come from the final state of the cluster, so a typo in a name is the same as not doing it.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Context | A saved "which cluster, which user, which namespace" choice in your kubeconfig |
| Dry run | Run a command without changing anything, usually to print what it would create |
| Generator | A `kubectl create` or `kubectl run` command that writes the YAML skeleton for you |
| Budget | The number of minutes you allow a task before you flag it and move on |
| Flag (a task) | Write its number down, leave it, and come back at the end |

### Do
1. Start the branch and a clean shell, then type the setup from memory and time yourself (target under two minutes):
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-04/week-13-speed
   bash --norc
   ```
   `bash --norc` opens a new, bare shell inside your current one, so none of your usual aliases exist, like the empty exam terminal. Now type the six setup lines from above. To leave the bare shell later, type `exit`. Check it worked:
   ```bash
   type k && echo $do && tail -1 ~/.vimrc
   ```
   You should see roughly `k is aliased to 'kubectl'`, then `--dry-run=client -o yaml`, then your vim line. If `k` is "not found", the alias line was mistyped. If you ran the vim line twice you will have the line twice in `~/.vimrc`, which is harmless.

2. Context drill: switch between your two clusters until it is automatic:
   ```bash
   k config get-contexts
   k config use-context lab-kubeadm && k config current-context && k get no -o name | head -1
   k config use-context lab-k3s && k config current-context && k get no -o name | head -1
   ```
   You should see a table with a `*` next to the current context, then `Switched to context "lab-kubeadm".`, `lab-kubeadm` and something like `node/cp1`. Then `lab-k3s` and your host's node name. Do it ten times. The point is that "switch, then confirm" becomes one thought.

3. One-time lab fix before the set: K3s ships metrics-server but kubeadm does not, so A4's HPA has nothing to read on lab-kubeadm. Install it there, pinned to one release so that every rebuild gets the same thing (the extra flag accepts the kubelets' self-signed certificates, which is fine in a lab):
   ```bash
   kubectl --context lab-kubeadm apply -f https://github.com/kubernetes-sigs/metrics-server/releases/download/v0.9.2/components.yaml
   kubectl --context lab-kubeadm -n kube-system patch deploy metrics-server --type=json \
     -p '[{"op":"add","path":"/spec/template/spec/containers/0/args/-","value":"--kubelet-insecure-tls"}]'
   kubectl --context lab-kubeadm top nodes
   ```
   After a minute the last command should print CPU and memory for every node.

   Then make the build script do the same, so the next rebuild doesn't lose it (this isn't part of the timed set). Put the version line with the other versions at the top of `infra/build-lab-kubeadm.sh`, and the rest at the end of the add-ons stage from week 9, above the final `echo`:
   ```bash Add to infra/build-lab-kubeadm.sh
   METRICS_SERVER=v0.9.2                   # at the top, beside K8S_MINOR

   # metrics-server, with the lab's kubelet certificate flag (week 13 Day 1)
   kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/download/$METRICS_SERVER/components.yaml
   ARGS=$(kubectl -n kube-system get deploy metrics-server -o jsonpath='{.spec.template.spec.containers[0].args}')
   [[ $ARGS == *kubelet-insecure-tls* ]] || kubectl -n kube-system patch deploy metrics-server --type=json \
     -p '[{"op":"add","path":"/spec/template/spec/containers/0/args/-","value":"--kubelet-insecure-tls"}]'
   ```
   `apply` is safe to repeat, but the patch is not: each run would add the flag again. So the script reads the container's arguments first and patches only if the flag isn't among them. There's no `--context` here because the stage sets `KUBECONFIG` to the new cluster's file. Check with `bash -n infra/build-lab-kubeadm.sh`; step 6 commits it.

4. Task set A, workloads (35 minutes in total; the budget is beside each task). Work with the timer on and do not open the solutions yet. Make the namespaces you need first if they do not exist, with `k create ns NAME`.
   - A1 (4 min) `use-context lab-kubeadm`. In namespace `apps`, create a Deployment `nginx-app` with image `nginx:1.27` and 3 replicas. Scale it to 5 and then update the image to `nginx:1.28`.
   - A2 (5 min) `use-context lab-kubeadm`. Create a pod `multi` in `apps` with two containers: `web` (`nginx:stable`) and `sidecar` (`busybox:stable`, `sleep 3600`), sharing an `emptyDir` mounted at `/shared` in both.
   - A3 (5 min) `use-context lab-k3s`. Create a ConfigMap `settings` in namespace `cfg` from a file `/tmp/app.properties` (create it with two lines), and mount it at `/etc/settings` in a pod `reader` (`busybox:stable`, `sleep 3600`).
   - A4 (6 min) `use-context lab-kubeadm`. Create an HPA for `nginx-app` targeting 65% CPU, 2 to 8 replicas, and give the Deployment a CPU request of `100m` so it works.
   - A5 (5 min) `use-context lab-kubeadm`. Create a Job `countdown` (`busybox:stable`) that runs `seq 5 -1 1`, needs 3 completions with 2 in parallel, and is cleaned up 60 seconds after it finishes.
   - A6 (5 min) `use-context lab-kubeadm`. Install the `podinfo` chart as release `web` in namespace `helm-test` with 2 replicas, then upgrade it to 3 replicas and roll back to revision 1.
   - A7 (5 min) `use-context lab-k3s`. A Deployment `api` in `cfg` must read environment variables `DB_USER` and `DB_PASS` from a Secret `db` (create both). Then change the password in the Secret and make the running pods pick it up.
5. Now open the worked solutions below and compare. Read the "why" notes even for tasks you passed.
6. Log your times and misses, and save the set to `drills/exam/set-a.md` with solutions in `drills/solutions/exam/set-a.md`. Leave the bare shell with `exit`, then commit:
   ```bash
   git add drills notes infra && git commit -m "drill: exam set A workloads; build script installs metrics-server"
   ```

:::details Worked solutions, set A, and why each works
**A1: Deployment, scale, update.**
```bash
k config use-context lab-kubeadm
k create ns apps
k -n apps create deploy nginx-app --image=nginx:1.27 --replicas=3
k -n apps scale deploy nginx-app --replicas=5
k -n apps set image deploy/nginx-app nginx=nginx:1.28
k -n apps rollout status deploy/nginx-app
```
`k create deploy` is the generator, so no YAML is needed. `set image deploy/NAME CONTAINER=IMAGE` needs the **container's** name, which `create deploy` sets to the same as the image name without the tag, here `nginx`. If you are not sure, this prints the container names:
```bash
k -n apps get deploy nginx-app -o jsonpath='{.spec.template.spec.containers[*].name}'
```
The last line of the solution above waits for the rollout and prints `successfully rolled out`, which is your proof.

**A2: two containers sharing a folder.** `k run` can only make a one-container pod, so generate it and edit:
```bash
k -n apps run multi --image=nginx:stable $do > multi.yaml
vi multi.yaml
```
```yaml multi.yaml, final version
apiVersion: v1
kind: Pod
metadata:
  name: multi
  namespace: apps
spec:
  containers:
    - name: web                  # rename the generated container from "multi" to "web"
      image: nginx:stable
      volumeMounts:
        - {name: shared, mountPath: /shared}
    - name: sidecar              # second container: just add another list item
      image: busybox:stable
      command: ["sleep", "3600"]
      volumeMounts:
        - {name: shared, mountPath: /shared}
  volumes:
    - name: shared               # an emptyDir is a scratch folder that lives as long as the pod
      emptyDir: {}
```
The pattern to remember: a **volume** is declared once under the pod's `spec.volumes`, and each container that wants it lists a **volumeMount** with the same `name`. Verify by writing a file from one container and listing it from the other; the second command should print `x`. The `-c` flag picks the container.
```bash
k -n apps exec multi -c web -- touch /shared/x
k -n apps exec multi -c sidecar -- ls /shared
```

**A3: ConfigMap from a file, mounted.**
```bash
k config use-context lab-k3s
printf 'mode=lab\nlevel=2\n' > /tmp/app.properties
k create ns cfg
k -n cfg create cm settings --from-file=/tmp/app.properties
k -n cfg run reader --image=busybox:stable $do -- sleep 3600 > reader.yaml
```
Edit `reader.yaml` under `spec` to add `volumes: [{name: s, configMap: {name: settings}}]`, and under the container `volumeMounts: [{name: s, mountPath: /etc/settings}]`. Apply, then verify; the listing should print `app.properties`, because the key (the file name) became a file in the folder:
```bash
k -n cfg exec reader -- ls /etc/settings
```

**A4: HPA.** A HorizontalPodAutoscaler works out "65% of what?". The answer is 65% of the pod's CPU *request*, so without a request it cannot compute and shows `<unknown>`. That is why the task asks for one.
```bash
k config use-context lab-kubeadm        # A3 left you on lab-k3s
k -n apps set resources deploy nginx-app --requests=cpu=100m
k -n apps autoscale deploy nginx-app --cpu-percent=65 --min=2 --max=8
k -n apps get hpa
```
Roughly `nginx-app Deployment/nginx-app cpu: 0%/65%  2  8  5`; REPLICAS drops from 5 to 2 after about five minutes of low load. If the left side stays `<unknown>`, run `k top nodes`; if that fails, metrics-server is not running (step 3 above installs it; the exam clusters have what the task needs).

**A5: Job.** 
```bash
k -n apps create job countdown --image=busybox:stable $do -- seq 5 -1 1 > job.yaml
```
Add under `spec:` the three fields `completions: 3`, `parallelism: 2` and `ttlSecondsAfterFinished: 60` (same indent level as `template:`). `completions` is how many successful runs are needed in total, `parallelism` is how many may run at once, and the TTL deletes the finished Job after 60 seconds. Verify with the command below (it shows `3/3` when done), and watch the Job vanish a minute later.
```bash
k -n apps get job countdown
```

**A6: Helm.**
```bash
helm repo add podinfo https://stefanprodan.github.io/podinfo
helm install web podinfo/podinfo -n helm-test --create-namespace --set replicaCount=2
helm upgrade web podinfo/podinfo -n helm-test --set replicaCount=3
helm history web -n helm-test
helm rollback web 1 -n helm-test
k -n helm-test get deploy
```
A Helm **release** is one installed copy of a chart, and each `install` or `upgrade` makes a numbered **revision**. `helm history` lists them, `rollback web 1` goes back to revision 1 (which is stored as a *new* revision 3 that looks like revision 1). Afterwards the Deployment is back at 2 replicas. In the exam the repo is usually already added, so use these to find a chart and its field names:
```bash
helm search repo NAME
helm show values CHART
```

**A7: Secret to env vars, and picking up a change.**
```bash
k config use-context lab-k3s
k -n cfg create secret generic db --from-literal=DB_USER=app --from-literal=DB_PASS=one
k -n cfg create deploy api --image=nginx:stable
k -n cfg set env deploy/api --from=secret/db
k -n cfg create secret generic db --from-literal=DB_USER=app --from-literal=DB_PASS=two $do | k apply -f -
k -n cfg rollout restart deploy/api && k -n cfg rollout status deploy/api
k -n cfg exec deploy/api -- printenv DB_PASS
```
`set env --from=secret/db` adds an `envFrom` block for you. Environment variables are fixed when a container starts, so editing the Secret does nothing to running pods. `rollout restart` replaces them, and the last line should print `two`. The `$do | k apply -f -` trick updates an existing object from generated YAML.
:::

### Check yourself
:::details Can you type the whole shell setup from memory?
Six lines: the `k` alias, `source <(kubectl completion bash)`, the `complete` line, `export do=...`, `export now=...` and the vim settings. If you cannot, retype it ten times today. In the exam, `type k` first, since the alias may already exist.
:::
:::details Which A task went over budget, and what exactly slowed you down?
Typically it is A2, A3 or A5 (editing YAML) or A6 (finding the Helm field). The fix is a habit, not more knowledge: generate with `$do`, edit only the fields the task changes, and bookmark the docs page for the object.
:::
:::details How do you make env vars from a changed Secret reach running pods?
Environment variables are read once, when the container starts. Change the Secret, then run `k rollout restart deploy/NAME` (with your Deployment's name) so new pods start and read the new value. (A Secret mounted as a *file* does update by itself after a delay.)
:::

Docs: tips qref compl

## Day 2: Cluster architecture tasks
Goal: Finish a set of cluster administration tasks on lab-kubeadm inside their budgets.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The two links at the bottom are the docs pages you would open in the real exam (the etcd backup page and the CSR page), so it is worth opening them once to see where the copyable commands sit.
:::

### Learn (20 min)

#### Why these tasks feel different
Cluster architecture is about a quarter of the exam. Unlike a workload task (generate YAML, edit, apply), these are **procedures**: a fixed list of commands, in order, often run on a specific node over SSH. You will not invent them; you will recall them or copy them from the docs. The skill is knowing the list, and checking each step worked before the next.

Think of it as servicing a car. You do not improvise. You follow the checklist: lift, drain, replace, refill, check. Where the comparison breaks: in a car shop a skipped step is obvious, but on a cluster a skipped step (say, forgetting `uncordon`) leaves things silently half-done.

#### SSH and "which machine am I on?"
The exam tells you which node to log into with `ssh NODE`. Inside that session `sudo -i` gives you root. You cannot ssh from there to another node (nested ssh is not supported), so **always `exit` back to the base terminal** before the next task. A very common mistake is typing `kubectl` commands for the next task while still inside the node, where there may be no kubeconfig. Make `exit` the last line of every node-based task. In your lab, `ssh lab@cp1` plays this role.

#### etcd backup: why four flags
**etcd** is the cluster's database: every object you ever created lives in it. Backing it up means asking etcd for a **snapshot** file. etcd's API only speaks TLS with client certificates, like a building where the door checks your badge, and you also check the building's sign. So `etcdctl` needs:
```text
--endpoints   where to knock                   https://127.0.0.1:2379
--cacert      who signed the server's cert     /etc/kubernetes/pki/etcd/ca.crt      (do I trust the building?)
--cert        my badge                         /etc/kubernetes/pki/etcd/server.crt  (who am I?)
--key         the secret half of my badge      /etc/kubernetes/pki/etcd/server.key
```
You do not need to memorise the paths. On a kubeadm control plane they are in the etcd static pod's manifest:

```bash
sudo grep -E 'cert-file|key-file|trusted-ca-file|listen-client' /etc/kubernetes/manifests/etcd.yaml
```

Reading the answer from the machine beats trusting memory.

#### RBAC in one paragraph
RBAC answers "may this person do this verb to this thing?". A **Role** lists allowed verbs on resources inside one namespace; a **RoleBinding** says who gets it. The cluster-wide twins are **ClusterRole** and **ClusterRoleBinding**. Subjects are users, groups or ServiceAccounts. Prove it with `k auth can-i VERB RESOURCE --as=...`, which is your "verify" for every RBAC task.

#### A user from a certificate
Kubernetes has no user database. A "user" is whoever presents a certificate signed by the cluster's CA, and the certificate's **CN** (common name) is the user name while each **O** (organisation) is a group. So to create user `kim` in group `qa`: make a private key, make a **CSR** (certificate signing request) with `/CN=kim/O=qa`, submit it as a `CertificateSigningRequest` object, **approve** it, and download the signed certificate from its status.

#### Words you just met
| Word | Plain meaning |
|---|---|
| etcd | The cluster's database, holding every object |
| Snapshot | A single file containing a copy of etcd's data at one moment |
| Static pod | A pod the kubelet runs straight from a file in `/etc/kubernetes/manifests`, no API needed (the control-plane parts run this way on kubeadm) |
| CSR | A request for the cluster to sign a certificate for a key you made |
| CRD | Custom Resource Definition: teaches the API a new kind of object |
| Kustomize | A way to patch YAML (set namespace, change image tags) without editing the original |
| Cordon / drain | Cordon: stop new pods landing on a node. Drain: cordon, plus move its pods away |

### Do
1. Type the Day 1 shell setup again from memory. Then Task set B, cluster architecture (45 minutes in total). Do not open the solutions yet.
   - B1 (7 min) `use-context lab-kubeadm`. On `cp1`, back up etcd to `/opt/etcd-backup.db` using the certificates in `/etc/kubernetes/pki/etcd`, and show the snapshot's revision and key count.
   - B2 (6 min) `use-context lab-kubeadm`. Create a ServiceAccount `ci-bot` in `ci` that can only `get`, `list` and `create` Deployments in `ci`. Show it can't delete them.
   - B3 (8 min) `use-context lab-kubeadm`. User `kim` (group `qa`) needs a certificate signed by the cluster: create the key and CSR, approve it through the API, and save the certificate to `/tmp/kim.crt`. Give group `qa` read access to pods in all namespaces.
   - B4 (6 min) `use-context lab-kubeadm`. Print the upgrade plan for the cluster and write the exact target version and the list of commands you'd run on a worker into `/tmp/upgrade-worker.txt`. Don't run the upgrade.
   - B5 (5 min) `use-context lab-kubeadm`. Which certificates on `cp1` expire first, and when? Write the answer to `/tmp/certs.txt`.
   - B6 (6 min) `use-context lab-kubeadm`. Install the CRD in `/tmp/crd.yaml` (copy your week 11 Backup CRD there first: `cp ~/k8s-lab/phase-03-cluster-admin/week-11/crd-backup.yaml /tmp/crd.yaml`), create one custom resource `weekly` with schedule `0 3 * * 0`, and list resources of that kind across all namespaces.
   - B7 (7 min) `use-context lab-kubeadm`. Using Kustomize, deploy `apps/web/overlays/lab-k3s` from your repo to lab-kubeadm in namespace `web-copy`, with the image tag overridden to `1.27`, without editing the overlay (write a new overlay that uses it as a base).
2. Open the worked solutions below, compare, and read each "why".
3. Break it on purpose: run B1 again **without** `--cacert` and read the error. You should see something like `x509: certificate signed by unknown authority` or `context deadline exceeded`. Both mean "the client cannot prove it is talking to the real etcd, or cannot connect". Add the flag back and it works. Then say out loud which file each of `--cacert`, `--cert` and `--key` points to (the CA that signed etcd, etcd's own badge, and the badge's secret half).
4. Log times and misses, save the set to `drills/exam/set-b.md`, and commit:
   ```bash
   git add drills notes && git commit -m "drill: exam set B cluster architecture"
   ```

:::details Worked solutions, set B, and why each works
**B1: etcd snapshot.**
```bash
ssh lab@cp1
sudo grep -E 'cert-file|key-file|trusted-ca-file' /etc/kubernetes/manifests/etcd.yaml
sudo ETCDCTL_API=3 etcdctl --endpoints=https://127.0.0.1:2379 \
  --cacert=/etc/kubernetes/pki/etcd/ca.crt --cert=/etc/kubernetes/pki/etcd/server.crt \
  --key=/etc/kubernetes/pki/etcd/server.key snapshot save /opt/etcd-backup.db
sudo etcdutl snapshot status /opt/etcd-backup.db -w table
exit
```
You should see `Snapshot saved at /opt/etcd-backup.db`, then a table with HASH, REVISION, TOTAL KEYS and TOTAL SIZE. (`etcdutl` is the newer tool for working on snapshot files; older `etcdctl snapshot status` still exists but is marked deprecated. If `etcdctl` or `etcdutl` is missing on your rebuilt `cp1`, that is a lab gap, not an exam one: install them as in week 9 Day 1.) Note that `snapshot save` talks to the live etcd (needs TLS flags), whereas `status` just reads a file (needs none).

**B2: ServiceAccount with limited rights.**
```bash
k create ns ci; k -n ci create sa ci-bot
k -n ci create role ci-bot --verb=get,list,create --resource=deployments.apps
k -n ci create rolebinding ci-bot --role=ci-bot --serviceaccount=ci:ci-bot
k auth can-i create deployments -n ci --as=system:serviceaccount:ci:ci-bot   # yes
k auth can-i delete deployments -n ci --as=system:serviceaccount:ci:ci-bot   # no
```
`--serviceaccount=NAMESPACE:NAME` has a colon, a common slip. `deployments.apps` names the API group so it is unambiguous. The last two lines are your proof and print `yes` and `no`.

**B3: user certificate and group RBAC.**
```bash
openssl genrsa -out /tmp/kim.key 2048
openssl req -new -key /tmp/kim.key -subj "/CN=kim/O=qa" -out /tmp/kim.csr
base64 -w0 < /tmp/kim.csr; echo        # copy this one long line
```
```yaml kim-csr.yaml
apiVersion: certificates.k8s.io/v1
kind: CertificateSigningRequest
metadata:
  name: kim
spec:
  request: <paste the base64 line here>
  signerName: kubernetes.io/kube-apiserver-client    # "sign this as a client certificate for the API"
  usages: ["client auth"]
```
```bash
k apply -f kim-csr.yaml
k certificate approve kim
k get csr kim -o jsonpath='{.status.certificate}' | base64 -d > /tmp/kim.crt
k create clusterrole pod-reader --verb=get,list,watch --resource=pods
k create clusterrolebinding qa-pod-reader --clusterrole=pod-reader --group=qa
k auth can-i list pods -A --as=kim --as-group=qa     # yes
```
The CSR object is copyable from the "Certificate Signing Requests" docs page, so you only fill in `request`. The status certificate is stored base64-encoded, hence `base64 -d`. A ClusterRoleBinding (not a RoleBinding) gives access in all namespaces.

**B4: upgrade plan and worker steps.**
```bash
ssh lab@cp1 'sudo kubeadm upgrade plan'
```
The plan prints the versions available and a command like `kubeadm upgrade apply v1.xx.y`. Write that target into the file along with the worker procedure (placeholders `1.xx.y`; on your Rocky nodes the package manager is `dnf`, on an exam host it may be `apt`, and the official upgrade page gives both):
```text
1. (node) upgrade the kubeadm package to 1.xx.y   # dnf install kubeadm-1.xx.y --disableexcludes=kubernetes
2. (node) sudo kubeadm upgrade node
3. (from kubectl) kubectl drain NODE --ignore-daemonsets
4. (node) upgrade kubelet and kubectl packages to 1.xx.y
5. (node) sudo systemctl daemon-reload && sudo systemctl restart kubelet
6. (from kubectl) kubectl uncordon NODE
```
Why this order: kubeadm first (it is the tool that knows what to do), then drain so workloads move away while the kubelet restarts, then uncordon so the node takes work again.

**B5: certificate expiry.**
```bash
ssh lab@cp1 'sudo kubeadm certs check-expiration'
```
You should see a table of certificates with `EXPIRES` and `RESIDUAL TIME` columns, plus the CAs further down (CAs live about 10 years, the leaf certificates about 1). The answer is the earliest EXPIRES date. Copy it to the file. They are usually all within minutes of each other because kubeadm made them together.

**B6: CRD and a custom resource.**
```bash
k apply -f /tmp/crd.yaml
k get crd | grep -i backup
k explain backup.spec           # find the field names the schema allows
```
Write the resource using your CRD's real kind and fields (below assumes a `Backup` with a `schedule` field; adjust to yours):
```yaml backup-weekly.yaml
apiVersion: lab.example.com/v1
kind: Backup
metadata: {name: weekly}
spec: {schedule: "0 3 * * 0"}
```
```bash
k apply -f backup-weekly.yaml && k get backups -A
```
Once a CRD is installed, its kind behaves like a built-in one: `k get`, `k explain` and `k delete` all work. `-A` lists across all namespaces.

**B7: Kustomize overlay on top of an overlay.** Make a new folder, for example `apps/web/overlays/lab-kubeadm-copy/`, with this `kustomization.yaml`:
```yaml kustomization.yaml
resources:
  - ../lab-k3s              # use the existing overlay as the base, untouched
namespace: web-copy         # applied last, over everything the base produced
images:
  - name: docker.io/library/nginx
    newTag: "1.27"          # name must match the image string in the base exactly
```
```bash
k create ns web-copy
k kustomize apps/web/overlays/lab-kubeadm-copy | head -40     # preview first
k apply -k apps/web/overlays/lab-kubeadm-copy
```
`k kustomize` previews the output without applying, a cheap check. The outer layer's `namespace` wins because Kustomize builds the base first and then applies the outer transformations over the result.
:::

### Check yourself
:::details Can you write the etcdctl snapshot command, all four TLS flags included, from memory?
```bash
sudo ETCDCTL_API=3 etcdctl --endpoints=https://127.0.0.1:2379 \
  --cacert=/etc/kubernetes/pki/etcd/ca.crt --cert=/etc/kubernetes/pki/etcd/server.crt \
  --key=/etc/kubernetes/pki/etcd/server.key snapshot save FILE
```
If you forget the paths, read them from `/etc/kubernetes/manifests/etcd.yaml` with grep.
:::
:::details In B7, why does the outer overlay's `namespace` win?
Kustomize first builds the base (which may already set a namespace), then applies the outer file's transformers to the result. The last layer applied overrides the earlier one.
:::
:::details Which B task would you flag and come back to in the real exam?
Usually B3 (many steps) and B7 (several moving parts). Flagging is not failure: it protects the quick points. Do the certain ones first.
:::

Docs: etcd rbac csr kust

## Day 3: Services and networking tasks
Goal: Finish a networking set across both clusters inside its budgets, including the Gateway API.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The two links at the bottom are the docs pages to open in the exam (NetworkPolicy has a copyable example; HTTPRoute is on the Gateway API site, which the Linux Foundation lists as allowed for the CKA; check the current Linux Foundation pages for the allowed list).
:::

### Learn (25 min)

#### Networking tasks are mostly small words
A networking task rarely needs a clever idea. It needs you to read four things exactly: the **namespace**, the **selector** (which pods), the **port**, and the **direction** (in or out). Miss one and your YAML is valid but wrong. So before writing, underline those words in the task text.

#### A throwaway test pod is your proof
You cannot see network rules by staring at YAML, so you test from inside the cluster with a pod that deletes itself afterwards:
```bash
k run t --rm -it --image=busybox:stable --restart=Never -- wget -qO- -T2 http://nginx-np.apps
k run t --rm -it --image=busybox:stable --restart=Never -- nslookup nginx-np.apps.svc.cluster.local
```
`--rm` deletes the pod when you exit, `-it` attaches your terminal, `-T2` makes `wget` give up after 2 seconds instead of hanging. **A response (even a 404 error page) means the connection worked. A timeout means something is blocking it.** Remember that reading rule; you will use it all day.

#### Services and DNS names
A Service gives a changing set of pods one stable address. Its types: **ClusterIP** (inside the cluster only), **NodePort** (also opens the same port, 30000 to 32767, on every node), **LoadBalancer** (asks the platform for an external address). Every Service also gets a DNS name:
```text
nginx-np . apps . svc . cluster.local
 service  namespace      cluster domain
```
From the same namespace the short name `nginx-np` works; from another one use `nginx-np.apps`. A **headless** Service has `clusterIP: None`, so DNS returns the pods' own addresses, and with a StatefulSet each pod gets its own name, `db-1.db.NAMESPACE.svc.cluster.local`.

#### NetworkPolicy: the rule that surprises everyone
By default every pod can talk to every pod. A **NetworkPolicy** changes that, but with a twist: a pod that is *selected* by any policy becomes **isolated for that direction**, and then only what the policies explicitly allow gets through. So there is no "deny" rule: you simply allow a short list and everything else is dropped. Like a nightclub: once a doorman is posted, only those on the list get in.

The detail the exam loves is the **dash**. Look at these two `from` lists:
```yaml
# ONE entry with two selectors: AND. Pods labelled frontend that are IN namespace web.
- from:
    - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: web}}
      podSelector: {matchLabels: {app: frontend}}

# TWO entries (each starts with a dash): OR. Any pod in web, OR frontend pods in the policy's own namespace.
- from:
    - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: web}}
    - podSelector: {matchLabels: {app: frontend}}
```
One dash makes it far more permissive. Copy a NetworkPolicy from the docs and edit the selectors rather than typing it from nothing. (NetworkPolicies only work if the cluster's network plugin enforces them. Calico on `lab-kubeadm` and K3s's built-in controller on `lab-k3s` both do.)

#### Ingress and Gateway API, briefly
An **Ingress** is "route web requests by host name and path to Services", served by a controller (Traefik in K3s). The **Gateway API** is its newer, more expressive cousin: a **Gateway** is the listener (port, host), and an **HTTPRoute** attached to it says where requests go, including splitting traffic by percentage with `weight`. In the exam, the task names the Gateway or GatewayClass to use.

#### Words you just met
| Word | Plain meaning |
|---|---|
| ClusterIP / NodePort | Service types: inside-only, and "also open a port on every node" |
| Headless Service | `clusterIP: None`; DNS answers with the pod addresses directly |
| NetworkPolicy | An allow-list for traffic to or from selected pods |
| Ingress | Host and path routing for web traffic, handled by a controller |
| Gateway / HTTPRoute | Gateway API's listener, and the routing rules attached to it |
| Weight | A share of traffic: 70 and 30 means about 70% and 30% |

### Do
1. Task set C, services and networking (40 minutes in total). Create the namespaces and the test workloads yourself where a task needs them (the solutions show quick ways).
   - C1 (4 min) `use-context lab-kubeadm`. Expose Deployment `nginx-app` in `apps` as a NodePort Service `nginx-np` on port 80, node port 30808, and curl it from the Rocky host via `worker1`.
   - C2 (5 min) `use-context lab-kubeadm`. From a pod in `default`, find the IP and full DNS name of Service `nginx-np` and write both into `/tmp/dns.txt`.
   - C3 (7 min) `use-context lab-kubeadm`. In namespace `secure`, allow ingress to pods labelled `app=api` only from pods labelled `app=frontend` in namespace `web` on TCP 8080. Block all other ingress to `app=api`.
   - C4 (6 min) `use-context lab-k3s`. Create an Ingress `shop` in namespace `shop` for host `shop.lab.test`: `/api` to Service `api` port 80 and `/` to Service `front` port 80 (create both).
   - C5 (8 min) `use-context lab-k3s`. Create an HTTPRoute `canary` in namespace `net` attached to Gateway `lab-gw` for host `canary.lab.test` that sends 70% to `blue` and 30% to `green`. Prove the split with 20 requests.
   - C6 (5 min) `use-context lab-kubeadm`. A pod in namespace `secure` can't resolve any names since someone added a policy. Fix it without deleting the policy. (Set up a deny-all egress first.)
   - C7 (5 min) `use-context lab-kubeadm`. Create a headless Service `db` for a 3-replica StatefulSet `db` (create it, `nginx:stable`) and resolve `db-1.db.<ns>.svc.cluster.local` from a pod.
2. Open the worked solutions below and compare.
3. Break it on purpose: in your C3 policy, put a dash in front of `podSelector` (making two entries). Apply it, then from a pod in `web` that is *not* labelled `app=frontend`, try the API pod. It now gets through. That is the AND-versus-OR trap, and it is the whole reason to read the YAML structure and not just the labels.
4. Save to `drills/exam/set-c.md` and commit:
   ```bash
   git add drills notes && git commit -m "drill: exam set C networking"
   ```

:::details Worked solutions, set C, and why each works
**C1: NodePort.**
```bash
k config use-context lab-kubeadm
k -n apps expose deploy nginx-app --name=nginx-np --type=NodePort --port=80 $do > np.yaml
```
Edit `np.yaml` so the port entry reads `- port: 80`, `targetPort: 80`, `nodePort: 30808`, then apply it (`expose` cannot set the node port, so you edit):
```bash
k apply -f np.yaml
```
From the host, this should show the nginx welcome page HTML:
```bash
curl -s http://worker1:30808 | head -3
```
If it hangs, check the Service has endpoints; this should list pod IPs:
```bash
k -n apps get endpoints nginx-np
```

**C2: DNS name and IP.**
```bash
k -n apps get svc nginx-np -o jsonpath='{.spec.clusterIP}'
k run t --rm -it --image=busybox:stable --restart=Never -- nslookup nginx-np.apps.svc.cluster.local
```
The nslookup output shows `Name: nginx-np.apps.svc.cluster.local` and the `Address:` (the ClusterIP). Write both into `/tmp/dns.txt`. The full name is `SERVICE.NAMESPACE.svc.cluster.local`, so you can derive it without a lookup, but looking proves it.

**C3: ingress only from `web`/`frontend` on 8080.** Quick test workloads first (busybox can serve HTTP on 8080):
```bash
k create ns secure; k create ns web
k -n secure run api --image=busybox:stable --labels=app=api -- httpd -f -p 8080
k -n secure expose pod api --port=8080
k -n web run frontend --image=busybox:stable --labels=app=frontend -- sleep 3600
k -n web run other --image=busybox:stable -- sleep 3600
```
```yaml c3.yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: api-from-frontend, namespace: secure}
spec:
  podSelector: {matchLabels: {app: api}}          # who is being protected
  policyTypes: [Ingress]                          # we are controlling traffic coming IN
  ingress:
    - from:
        - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: web}}   # no dash before podSelector: AND
          podSelector: {matchLabels: {app: frontend}}
      ports: [{protocol: TCP, port: 8080}]
```
Apply it with `k apply -f c3.yaml`. Test from the allowed pod; it should print something (even `wget: server returned error: HTTP/1.1 404 File not found` counts: that is a connection):
```bash
k -n web exec frontend -- wget -qO- -T2 http://api.secure:8080
```
From `other` the same request should time out (`download timed out`):
```bash
k -n web exec other -- wget -qO- -T2 http://api.secure:8080
```

**C4: Ingress.**
```bash
k config use-context lab-k3s
k create ns shop
k -n shop create deploy api --image=nginx:stable && k -n shop expose deploy api --port=80
k -n shop create deploy front --image=nginx:stable && k -n shop expose deploy front --port=80
k create ingress shop -n shop --class=traefik --rule="shop.lab.test/api*=api:80" --rule="shop.lab.test/*=front:80"
k -n shop get ingress
curl -s -H "Host: shop.lab.test" http://localhost/api | head -3
```
In `--rule`, a trailing `*` means a Prefix path match. K3s ships Traefik, class name `traefik` (`k get ingressclass` lists the classes). The `/api` request reaching nginx and returning its 404 page is a *pass*: it proves routing worked, because nginx has no `/api` page.

**C5: weighted HTTPRoute.** Week 5 Day 4 left the `lab-gw` Gateway and the `blue` and `green` Services in namespace `net`, each answering with its own colour; check with `k -n net get gateway,svc`. Only if `blue` and `green` are gone, recreate quick test backends:
```bash
for c in blue green; do
  k -n net create deploy $c --image=busybox:stable -- sh -c "mkdir -p /www && echo $c > /www/index.html && httpd -f -p 80 -h /www"
  k -n net expose deploy $c --port=80
done
```
```yaml c5.yaml
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata: {name: canary, namespace: net}
spec:
  parentRefs: [{name: lab-gw}]          # attach to the Gateway; add "namespace:" if lab-gw lives elsewhere
  hostnames: ["canary.lab.test"]
  rules:
    - backendRefs:
        - {name: blue, port: 80, weight: 70}
        - {name: green, port: 80, weight: 30}
```
Apply it with `k apply -f c5.yaml`, then prove the split by sending 20 requests to the Gateway's port 8080 on the host, as in week 5, and counting the answers:
```bash
for i in $(seq 20); do curl -s -H "Host: canary.lab.test" http://127.0.0.1:8080/; done | sort | uniq -c
```
You should see roughly 14 blue answers and 6 green ones (random, so not exact). If nothing answers, read the `Accepted` and `ResolvedRefs` conditions:
```bash
k -n net describe httproute canary
```

**C6: DNS blocked by a deny-all egress.** First the problem, then the fix:
```bash
k config use-context lab-kubeadm
k apply -f - <<'YAML'
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: deny-all-egress, namespace: secure}
spec: {podSelector: {}, policyTypes: [Egress]}
YAML
k -n secure run t --image=busybox:stable -- sleep 3600
k -n secure exec t -- nslookup kubernetes.default      # hangs / "timed out": DNS is blocked
```
The fix is an *additional* policy (policies add up; they never subtract). It allows port 53 to CoreDNS:
```yaml allow-dns.yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: allow-dns, namespace: secure}
spec:
  podSelector: {}
  policyTypes: [Egress]
  egress:
    - to:
        - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: kube-system}}
          podSelector: {matchLabels: {k8s-app: kube-dns}}
      ports: [{protocol: UDP, port: 53}, {protocol: TCP, port: 53}]
```
After `k apply -f allow-dns.yaml`, `nslookup kubernetes.default` answers again, but `wget` to anything else still times out, which is correct: only DNS was asked for. DNS needs UDP **and** TCP 53.

**C7: headless Service and StatefulSet.**
```yaml c7.yaml
apiVersion: v1
kind: Service
metadata: {name: db, namespace: apps}
spec:
  clusterIP: None            # headless
  selector: {app: db}
  ports: [{port: 80}]
---
apiVersion: apps/v1
kind: StatefulSet
metadata: {name: db, namespace: apps}
spec:
  serviceName: db            # ties pod names to the headless Service
  replicas: 3
  selector: {matchLabels: {app: db}}
  template:
    metadata: {labels: {app: db}}
    spec:
      containers: [{name: nginx, image: "nginx:stable"}]
```
```bash
k apply -f c7.yaml && k -n apps get pods -l app=db
k run t --rm -it --image=busybox:stable --restart=Never -- nslookup db-1.db.apps.svc.cluster.local
```
You should see the pods `db-0`, `db-1`, `db-2` created one by one, and nslookup returning `db-1`'s own pod IP.
:::

### Check yourself
:::details In C3, what changes if you put a dash before `podSelector`?
It turns AND into OR. The policy then allows every pod in namespace `web` (any label) *and* any `app=frontend` pod in the policy's own namespace, which is far wider than the task asked.
:::
:::details How did you prove the 70/30 split in C5?
By sending 20 or more requests from a loop and counting the answers with `sort | uniq -c`. Expect roughly 14 and 6, not exactly, because the split is random per request.
:::
:::details Which docs page has a copyable NetworkPolicy, and how long did it take to find?
Search "network policies" on kubernetes.io; the Concepts page has an example. If it took you more than 20 seconds, add it to `notes/docs-map.md`.
:::

Docs: svc np gwhttp ing

## Day 4: Storage and troubleshooting tasks
Goal: Finish a storage and troubleshooting set inside its budgets, with troubleshooting done first rather than last.

:::note
**Outside reading needed today: none.** Everything you need is on this page. One thing to check yourself, honestly flagged below: whether the NFS driver in your lab supports growing a volume (task D5).
:::

### Learn (25 min)

#### Troubleshooting is the biggest slice, so it gets a method
Troubleshooting is about 30% of the exam, the largest single domain. A fault hunt is open-ended, which makes it dangerous: you can sink 20 minutes into one broken thing. Two rules protect you:
1. **A hard budget.** Eight minutes, then flag it and move on. Unfinished troubleshooting loses the same points whether you spent 8 minutes or 25.
2. **A funnel.** Go from wide to narrow, always in the same order, so you never wonder "what next?".

An everyday comparison: a doctor does not start with surgery. They check temperature and pulse first (wide), then ask where it hurts (narrower), then run a test (specific). The comparison breaks because in a cluster the "patient" can be several things at once, so you work down the funnel again for each symptom.

#### The funnel
```text
1. k get nodes                                  Are all nodes Ready?
2. k get pods -A | grep -v -E 'Running|Completed'   Which pods are unhealthy, and in which namespace?
3. k describe <sick thing>                      Read the Events at the BOTTOM first.
4. k logs <pod> (and --previous)                What did the app itself say?
5. ssh to the node; systemctl status kubelet containerd; journalctl -u kubelet -n 30
                                                Is the node-level software running?
6. Control plane pods are files:                A typo in /etc/kubernetes/manifests/*.yaml breaks them
   ls /etc/kubernetes/manifests; sudo crictl ps -a
```
Reading hints: `Pending` means "no home yet" (look at Events for scheduling reasons), `ImagePullBackOff` means "cannot fetch the image" (typo in name or tag), `CrashLoopBackOff` means "starts, dies, retried with a growing delay" (read the logs), `NotReady` node means its kubelet is not reporting (go to the node).

#### `logs` versus `logs --previous`
When a container crashes and restarts, `k logs POD` shows the **new** container, which has often printed nothing yet. `k logs POD --previous` shows the **last crashed** one, which is where the error message lives.

#### Storage: the chain of three
A pod gets durable storage through a chain:
```text
Pod  --uses-->  PersistentVolumeClaim (PVC)  --binds to-->  PersistentVolume (PV)
"I need a disk"   "a request for 2Gi, RWO"                   "an actual piece of storage"
```
A **PV** is a piece of storage, a **PVC** is a request for some, and Kubernetes **binds** a claim to a volume that matches: same `storageClassName`, big enough, a compatible access mode. A PVC that stays `Pending` almost always means "nothing matches", so check the class, the size and the access mode. A **StorageClass** says how to create volumes automatically; a PV with a class name but no real StorageClass behind it still binds by matching the *name*, which is how the manual PV in D4 works. The `Retain` reclaim policy means that when the claim is deleted, the PV and its data stay (and the PV goes to `Released`, unusable until an admin clears it).

#### Words you just met
| Word | Plain meaning |
|---|---|
| PV / PVC | The storage itself / a claim (request) for storage |
| StorageClass | A recipe for creating volumes on demand |
| Access mode | RWO: one node read-write, ROX: many nodes read-only, RWX: many nodes read-write |
| Reclaim policy | What happens to a PV after its claim is deleted: `Retain` keeps it, `Delete` removes it |
| Events | A log of what the cluster did to an object, at the bottom of `k describe` |
| CrashLoopBackOff | The container keeps dying; Kubernetes waits longer between restarts |

### Do
1. Prepare the breaks: run `drills/breakfix/break.sh` twice for D1 and D2, without looking at which ones it picked, and for D3 have someone break `worker2` (or stop its kubelet yourself with `ssh lab@worker2 'sudo systemctl stop kubelet'`). Start the timer. **Do the troubleshooting tasks first.**
2. Task set D, troubleshooting and storage (50 minutes in total):
   - D1 (8 min) `use-context lab-kubeadm`. Something is wrong with the cluster. Find it and fix it.
   - D2 (8 min) `use-context lab-kubeadm`. Something else is wrong. Find it and fix it.
   - D3 (8 min) `use-context lab-kubeadm`. Node `worker2` is `NotReady`. Make it Ready.
   - D4 (6 min) `use-context lab-kubeadm`. Create a PV `pv-archive` (2Gi, RWO, `Retain`, hostPath `/srv/archive`, class `archive`) and a claim `archive` in `apps` that binds to it, and use it in a pod `archiver`.
   - D5 (5 min) `use-context lab-kubeadm`. Expand the claim `shared` (create it first: 1Gi from `nfs-csi`) to 3Gi while a pod is using it.
   - D6 (5 min) `use-context lab-kubeadm`. The pod `logger` in `apps` keeps restarting (set it up with a command that exits non-zero after printing a message). Write the message it printed before its last crash to `/tmp/logger.txt`.
   - D7 (5 min) `use-context lab-kubeadm`. Write every pod in all namespaces that isn't `Running` or `Succeeded`, as `namespace/name`, to `/tmp/unhealthy.txt`.
3. Open the worked solutions below and read the "why".
4. Save to `drills/exam/set-d.md` and commit:
   ```bash
   git add drills notes && git commit -m "drill: exam set D troubleshooting and storage"
   ```

:::details Worked solutions, set D, and why each works
**D1 to D3: run the funnel.** The faults are unknown, so the method is the answer:
```bash
k get nodes; k get pods -A | grep -v -E 'Running|Completed'
k describe node worker2 | sed -n '/Conditions/,/Addresses/p'
ssh lab@worker2 'systemctl status kubelet containerd --no-pager; sudo journalctl -u kubelet -n 30 --no-pager'
ssh lab@cp1 'sudo crictl ps -a | grep -v Running'
k get events -A --sort-by=.lastTimestamp | tail -20
```
What the output tells you. In the node Conditions, `Ready Unknown` plus "Kubelet stopped posting node status" means the kubelet is down. Then on the node: `inactive (dead)` means start it with the command below; `failed` means read the journal for the reason, commonly a wrong file path in `/var/lib/kubelet/config.yaml` or an unreachable containerd. After the fix, wait about 30 seconds and `k get nodes` should show `Ready`. If a control-plane pod (apiserver, scheduler, controller-manager) is missing, look for a typo in its file in `/etc/kubernetes/manifests`; the kubelet restarts the pod by itself once the file is correct. If you are past eight minutes, flag it. The command to start a stopped kubelet is:
```bash
ssh lab@worker2 'sudo systemctl enable --now kubelet'
```

**D4: manual PV, claim and pod.**
```yaml d4.yaml
apiVersion: v1
kind: PersistentVolume
metadata: {name: pv-archive}
spec:
  capacity: {storage: 2Gi}
  accessModes: [ReadWriteOnce]
  persistentVolumeReclaimPolicy: Retain
  storageClassName: archive          # the claim must use this exact name
  hostPath: {path: /srv/archive, type: DirectoryOrCreate}   # create the folder if missing
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: archive, namespace: apps}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: archive
  resources: {requests: {storage: 2Gi}}
---
apiVersion: v1
kind: Pod
metadata: {name: archiver, namespace: apps}
spec:
  containers:
    - name: c
      image: busybox:stable
      command: ["sleep", "3600"]
      volumeMounts: [{name: data, mountPath: /data}]
  volumes:
    - name: data
      persistentVolumeClaim: {claimName: archive}
```
Apply it with `k apply -f d4.yaml`, then verify with the command below: the PVC says `Bound` and the PV `Bound` with CLAIM `apps/archive`.
```bash
k get pv,pvc -n apps
```
This one is easy to copy from the "Configure a Pod to Use a PersistentVolume for Storage" page, then change names. If the claim sits in `Pending`, compare class, size and mode with the PV. (`hostPath` is for single-node testing: the data lives on whichever node the pod landed on.)

**D5: expand a claim in use.** Set-up first: a claim `shared` (1Gi, `ReadWriteMany`, `storageClassName: nfs-csi`) and a pod that mounts it, shaped like D4's claim and pod. Then:
```bash
k get sc nfs-csi -o jsonpath='{.allowVolumeExpansion}'     # must print true
k -n apps patch pvc shared -p '{"spec":{"resources":{"requests":{"storage":"3Gi"}}}}'
k -n apps get pvc shared
k -n apps describe pvc shared | tail -8
```
Expansion needs two things: the StorageClass has `allowVolumeExpansion: true`, **and** the storage driver supports resizing. If the first line prints nothing, you must edit the StorageClass first (`k edit sc NAME`). **Unsure, check on your lab:** whether the NFS CSI driver supports resizing is not confirmed here; if the claim shows a resize error in Events, the driver does not, and the technique to remember is the checklist above, which you can also practise on any class that supports expansion. In the exam the task will use a class set up for it.

**D6: the last crash's message.**
```bash
k -n apps run logger --image=busybox:stable -- sh -c 'echo "disk check failed"; exit 1'
k -n apps get pod logger          # CrashLoopBackOff after a few restarts
k -n apps logs logger --previous > /tmp/logger.txt
cat /tmp/logger.txt               # disk check failed
```
`--previous` reads the log of the container instance that died last. Plain `logs` may be empty, because the current instance has just started.

**D7: unhealthy pods as `namespace/name`.**
```bash
k get pods -A --field-selector=status.phase!=Running,status.phase!=Succeeded \
  -o jsonpath='{range .items[*]}{.metadata.namespace}/{.metadata.name}{"\n"}{end}' > /tmp/unhealthy.txt
```
`--field-selector` filters on the server side (commas mean AND). The jsonpath `range ... end` loops over the list and prints one line per pod. A caveat covered in Check yourself: this misses crash-looping pods.
:::

### Check yourself
:::details Did you stay inside the budget on D1 to D3, or chase one problem too long?
If you passed 8 minutes on one, the right move was to flag it. Note which layer you were stuck on (node, control plane, workload, network) in `notes/mistakes.md`.
:::
:::details A crash-looping pod still has phase `Running`. How would you catch those in D7 as well?
The *phase* is a coarse field and a crash-looping pod is often `Running`; the STATUS column shows the finer state. Filter on that column instead:
```bash
k get pods -A --no-headers | awk '$4!="Running" && $4!="Completed" {print $1"/"$2}'
```
For pods shown `Running` but `0/1` ready, also compare the READY column.
:::
:::details What's the difference between `logs` and `logs --previous`?
`logs` shows the current container instance; `--previous` shows the one that just crashed, where the error message usually is.
:::

Docs: dbgc pvpod dbgpod

## Day 5: Redo the weakest drills
Goal: Clear your backlog of slow and missed tasks from phases 2 and 3 and this week.

:::note
**Outside reading needed today:** you will use the kubernetes.io documentation site itself for the "docs race" in step 3. That is the practice: finding the right page fast. The page names are listed in the worked answer, so you are never stuck. Everything else is on this page.
:::

### Learn (20 min)

#### Fix patterns, not tasks
If you got ten tasks wrong, you did not make ten mistakes. You usually made two or three *kinds* of mistake several times. Re-running the tasks you already do well feels good and teaches nothing. So today you hunt for patterns:
1. Open `notes/mistakes.md` and give each entry one of four labels: **knowledge** (did not know how), **speed** (knew how, too slow), **reading** (misread the task), **verification** (did it wrong and did not check).
2. Count each label. The biggest pile is your real weakness, and each label has a different cure.

```text
Label          Typical cause                          Cure
knowledge      never learned or forgot a procedure    read the page, write a one-line fix, drill it
speed          typing YAML, hunting for docs          generator ($do), a bookmark, repetition
reading        missed "only", "in namespace x"        underline scope words before typing
verification   "created" is not "working"             always run one proof command
```
Think of a golfer reviewing a bad round: they do not replay all 18 holes, they find that three bunker shots cost them six strokes and practise bunker shots.

#### Speed tools that cost nothing
These save minutes in almost every task:
```bash
k explain pod.spec.containers.livenessProbe      # field names and types from the cluster itself; add --recursive for the whole tree
k create deploy web --image=nginx $do > web.yaml # generate, then edit, then apply
k -n apps get svc nginx-np -o jsonpath='{.spec.clusterIP}'   # pull one value without scrolling
k get pods -o custom-columns=NAME:.metadata.name,IMAGE:.spec.containers[*].image   # a small table
k get pods --sort-by=.metadata.creationTimestamp # sorted by age
history | grep etcdctl                           # find a long command you typed earlier (same session only)
k get pods -A | grep -v Running                  # the first look at any cluster
```
`explain` is a docs page that works offline.

#### The docs race
The exam lets you use the kubernetes.io docs and its search box (check the current Linux Foundation pages for the exact allowed list). Speed comes from knowing the **name of the page**, not from reading it. Search words that work: "etcd backup", "kubeadm upgrade", "network policy". Copy the example, then trim it. A page that takes you more than 20 seconds goes into `notes/docs-map.md`, one line each: topic, page title, and the section to jump to.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Pattern | A kind of mistake you repeat, as opposed to a one-off slip |
| Docs map | Your own list of "topic, page title, section" so lookups are fast |
| `explain` | A kubectl command that prints field documentation from the API itself |
| Break-it | Taking away one crutch (say `$do`) on purpose to see how much you depend on it |

### Do
1. List your ten slowest or missed tasks across `drills/` (phases 2 and 3 and sets A to D). Label each with knowledge, speed, reading or verification in `notes/mistakes.md`, and count the labels.
2. Run the ten tasks in a random order, docs only, with the original budgets. Anything still over budget goes on a list for week 14. A task is "closed" when it is correct and inside budget **twice in a row**.
3. Docs race, 20 seconds each, with a stopwatch: "etcd backup", "kubeadm upgrade", "pod security context", "service account token", "taint", "persistent volume hostPath", "network policy", "liveness probe", "ingress tls", "gateway httproute". For each: type the words into the kubernetes.io search, open the right page, and find the example. Note the time.
4. Write `notes/docs-map.md` entries for any page that took longer than 20 seconds. One line each, for example `etcd backup | Operating etcd clusters | section "Backing up an etcd cluster"`.
5. Break it on purpose: for your worst drill, redo it with the one thing you rely on removed (the `$do` variable, or the docs), and note what the drill needs to teach you. If removing `$do` doubled your time, you know exactly how much it is worth, so type its definition ten times.
6. Commit:
   ```bash
   git add drills notes && git commit -m "drill: weakest tasks retake"
   ```

:::details Reference docs pages for the race (so you are never stuck)
- etcd backup: *Operating etcd clusters for Kubernetes*, section "Backing up an etcd cluster"
- kubeadm upgrade: *Upgrading kubeadm clusters*
- pod security context: *Configure a Security Context for a Pod or Container*
- service account token: *Configure Service Accounts for Pods*
- taint: *Taints and Tolerations*
- persistent volume hostPath: *Configure a Pod to Use a PersistentVolume for Storage*
- network policy: *Network Policies*
- liveness probe: *Configure Liveness, Readiness and Startup Probes*
- ingress tls: *Ingress*, section "TLS"
- gateway httproute: *HTTPRoute* on the Gateway API site (check the current Linux Foundation pages for whether it is allowed in your exam)

Page titles occasionally change, so search by the keywords and not by exact title.
:::
:::details How to turn a slow task into a fast one (worked example)
Say "NetworkPolicy by hand took 9 minutes". Diagnosis: speed, and partly knowledge of the shape. Cure: (1) open the docs page once and keep its example in a file `drills/snippets/netpol.yaml`; (2) drill "search, copy, change selectors, apply, test with a throwaway pod" until it takes under 4 minutes twice; (3) log "NetworkPolicy: copy from docs, mind the dash" in `notes/mistakes.md`. In the exam you cannot use your own snippet files, but the drill trained your fingers on the docs path.
:::

### Check yourself
:::details Which three mistakes appear most often in your notes?
Name the three labels or topics with the biggest piles. Those, not the tasks you failed most recently, are your plan for week 14.
:::
:::details Is there any task type you still can't start without the docs?
Starting with the docs open is fine; the exam allows it. What matters is whether you know *which* page. If you cannot start even with that, it is a knowledge gap: read the page and write a drill for it.
:::

Docs: kdocs qref tips

## Day 6 (weekend): A full two-hour mock
Goal: Sit a two-hour mock exam of 17 mixed tasks under exam conditions, then review every miss. Allow about 3.5 hours.

:::note
**Outside reading needed today: one quick check on another website.** Before you start, open the CKA exam page and the Linux Foundation's "Important Instructions: CKA and CKAD" page (links at the bottom) and confirm the number of tasks, the pass mark, the duration and the Kubernetes version the exam uses. This course quotes them (15 to 20 tasks, 66%, 2 hours), but exam details can change, so **check the current Linux Foundation pages** and adjust today's mock if they differ. The rest is on this page.
:::

### Learn (20 min)

#### A mock is a measurement, not a performance
The point of a mock is to find out where you stand, honestly, while you can still change it. A high score you got by cheating (peeking at your old notes, leniently marking) tells you nothing, and a low score you earned honestly tells you exactly what to fix. Think of stepping on the bathroom scales: you do not get a better reading by holding the wall.

#### Time is a budget
17 tasks in 120 minutes is about 7 minutes each, but tasks are not equal. Troubleshooting tasks weigh more *and* take more time, a simple `create` takes two minutes. So you do not work in order. You work in **passes**:
```text
 0:00  Shell setup (2 min).
 0:02  Skim every task title and weight (5 min). Mark each: Q = quick and certain, M = medium, L = long or unsure.
 0:07  PASS 1: do all the Q tasks. Run use-context, read, do, verify. Target: roughly 40 minutes for these.
 0:50  PASS 2: do the M tasks, troubleshooting first. If a task passes its budget, flag it and move on.
 1:35  PASS 3: go back to the flagged L tasks and take any partial credit you can.
 1:50  Final 10 minutes: re-verify the last tasks you did, and anything that could have left a resource broken.
```
Reasoning: points per minute are highest on the quick, certain tasks, so bank those first, so that a hard task cannot eat your time. A half-finished task still often scores something, since the checker looks at several end-state conditions, which is why a flagged task is worth returning to.

#### Reading the task, again
For each task, before typing, write on your scratch paper one line: `ctx / ns / names / proof`. For example `lab-kubeadm / apps / nginx-app, nginx:1.28 / rollout status`. It takes ten seconds and prevents the three classic losses: wrong cluster, wrong namespace, misspelled name.

#### Marking honestly
A task counts only if its result **verifies**. "I think it would work" is zero. Partial credit is allowed where a task has clearly separate parts (for example the Deployment is right but the HPA is missing). Mark each task full, partial or zero and weigh it (see the layout below).

#### Words you just met
| Word | Plain meaning |
|---|---|
| Pass | One sweep through the task list doing one kind of task |
| Triage | Sorting tasks into quick, medium and long before starting |
| Weight | How many marks a task is worth |
| End state | What the checker looks at: what exists in the cluster when you finish |

### Do
1. Build the mock from your drills: 5 troubleshooting, 4 cluster architecture, 3 networking, 3 workloads and scheduling, 2 storage. **Reword** each so you cannot answer from memory: change every name, port, number and namespace, and swap one detail (for example a different NodePort, a different image tag, a policy in the other direction). Write them in `drills/exam/mock-1.md` with a weight per task (troubleshooting tasks weigh more) and prepare any breaks needed (use `break.sh` for two of the troubleshooting tasks). Ask a friend to build it if you can: you will not know what is coming.
2. Sit it in one go: open the phase 4 page timer, press Start, and press Next task after each one. No notes; kubernetes.io docs only. Keep your flagged list on paper. Stop at 2 hours, even mid-task.
3. Mark it honestly: a task counts only if its result verifies. Work out a weighted score.
4. Review every task you missed or ran slowly: why, and the faster way. Label each knowledge, speed, reading or verification, and add each to `notes/mistakes.md`.
5. Write `notes/week-13.md` with the score and the review, then commit, push, open a pull request with what you learned, and merge it:
   ```bash
   git add . && git commit -m "drill: mock exam 1 and review" && git push -u origin phase-04/week-13-speed
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Reference mock layout and scoring
```text
Domain (weight)                 Tasks   Suggested task weights
Troubleshooting (30)            5       6 each
Cluster architecture (25)       4       6, 6, 6, 7
Services and networking (20)    3       6, 7, 7
Workloads and scheduling (15)   3       5 each
Storage (10)                    2       5 each
```
Score each task as full, partial or zero only if its result verifies, add the weights, and aim for the weighted total to clear the pass mark (66%, per the Linux Foundation, check the current page) with room to spare. Per-domain totals show where you lost points. The weights above total 100, so your score is a straight percentage.
:::
:::details Worked example: rewording a drill so it is a real test
Original (Day 2, B2): "Create a ServiceAccount `ci-bot` in `ci` that can `get`, `list` and `create` Deployments in `ci`."
Reworded for the mock: "In namespace `build`, create ServiceAccount `deployer`. It may `get` and `patch` Deployments and `list` Pods, but nothing else. Prove it cannot `delete` Deployments."
What changed: new names, one verb swapped, a second resource added (so one Role needs two rules, which tests whether you know you can have several `--verb`/`--resource` pairs, for example by running `k create role` and then editing, or by writing the Role YAML), and a negative proof. If you cannot do the reworded one in 7 minutes, you learned the task and not the technique.
:::

### Check yourself
:::details What was your weighted score, and which domain lost the most points?
Write both numbers down, and the exact tasks. The domain that lost the most *weight* (not the most tasks) is your priority, and troubleshooting is the heaviest.
:::
:::details How many tasks did you flag, and did you get back to them?
If you flagged none, you probably did not triage. If you flagged many and returned to none, your pass 3 time was too short, so cut pass 1 and 2 overruns.
:::
:::details What will you do differently in the first killer.sh session next week?
Pick one change you can act on, for example "write `ctx / ns / names / proof` for every task" or "stop at 8 minutes, no exceptions". One concrete change beats five vague ones.
:::

Docs: cka tips hand
