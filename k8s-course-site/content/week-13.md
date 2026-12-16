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
Every task this week starts with a context line, because the exam runs on several clusters. Use the CKA practice timer on the phase 4 page for the longer sets: press Next task as you finish each one, and anything over about 7 minutes turns pink.

### Rules for every set
- Only `kubectl`, the terminal, and kubernetes.io docs. No notes, no search engine.
- Read the whole task once, run the context line, then start.
- Verify each result before moving on. Flag anything over budget and come back to it.
- Afterwards, log every miss and slow task in `notes/mistakes.md`, with the faster way.

## Day 1: Exam shell setup and workload tasks
Goal: Set up your shell from memory in under two minutes, then finish a workloads task set inside its budget.

### Learn (15 min)
- The exam terminal is a fresh Linux shell. The Linux Foundation's instructions say the exam hosts have `kubectl` with the `k` alias and Bash completion pre-configured, plus `yq`, `curl`, `wget` and `man`; check with `type k` and don't depend on it. Tasks run on a designated host you reach with `ssh NODE`, you can use `sudo -i` there, and nested ssh isn't supported, so `exit` back to the base terminal between tasks. Use Ctrl+Alt+W, not Ctrl+W, in the exam browser, and Ctrl+Shift+C and Ctrl+Shift+V to copy and paste in the terminal. Your setup is short enough to type from memory.
- `export do="--dry-run=client -o yaml"` and `export now="--force --grace-period=0"` save the two longest flag groups. Typing `$do` is safer than remembering flag order.
- vim needs three settings for YAML: spaces not tabs, two-space indents, and autoindent. Put them in `~/.vimrc` before the first task.
- Contexts: `kubectl config use-context NAME` switches cluster; `kubectl config set-context --current --namespace=NS` saves typing `-n` for a task. Reset it at the start of the next task.
- **How to learn this:**
  - **Anchor:** The first two minutes are muscle memory. Everything after that is reading the task and choosing the right generator.
  - **Inspect or break:** Open a bare `bash --norc` and type the setup. Delete the `$do` variable halfway through a task and feel the cost.
  - **Recall check:** Type the whole setup, with the vim settings, from memory in under two minutes.
  - **Log it:** Log each A task that ran over budget, with the slow step, in `notes/mistakes.md`.
  - **Next:** Day 2 moves to the long, procedural tasks that make up the cluster architecture domain.
- **Read more:** [kubectl quick reference](https://kubernetes.io/docs/reference/kubectl/quick-reference/); [Enable shell autocompletion](https://kubernetes.io/docs/tasks/tools/install-kubectl-linux/#enable-shell-autocompletion)

### Do
1. Start the branch and a clean shell, then type the setup from memory and time yourself (target under two minutes):
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-04/week-13-speed
   bash --norc
   alias k=kubectl
   source <(kubectl completion bash)
   complete -o default -F __start_kubectl k
   export do="--dry-run=client -o yaml"
   export now="--force --grace-period=0"
   printf 'set expandtab tabstop=2 shiftwidth=2 autoindent number\n' >> ~/.vimrc
   ```
2. Context drill: switch between `lab-k3s` and `lab-kubeadm` ten times, each time printing the current context and a node name, until the commands come without thinking:
   ```bash
   k config get-contexts
   k config use-context lab-kubeadm && k config current-context && k get no -o name | head -1
   ```
3. Task set A, workloads (35 minutes total). Run the context line first for each.
   - A1 (4 min) `use-context lab-kubeadm`. In namespace `apps`, create a Deployment `nginx-app` with image `nginx:1.27` and 3 replicas. Scale it to 5 and then update the image to `nginx:1.28`.
   - A2 (5 min) `use-context lab-kubeadm`. Create a pod `multi` in `apps` with two containers: `web` (`nginx:stable`) and `sidecar` (`busybox:stable`, `sleep 3600`), sharing an `emptyDir` mounted at `/shared` in both.
   - A3 (5 min) `use-context lab-k3s`. Create a ConfigMap `settings` in namespace `cfg` from a file `/tmp/app.properties` (create it with two lines), and mount it at `/etc/settings` in a pod `reader` (`busybox:stable`, `sleep 3600`).
   - A4 (6 min) `use-context lab-kubeadm`. Create an HPA for `nginx-app` targeting 65% CPU, 2 to 8 replicas, and give the Deployment a CPU request of `100m` so it works.
   - A5 (5 min) `use-context lab-kubeadm`. Create a Job `countdown` (`busybox:stable`) that runs `seq 5 -1 1`, needs 3 completions with 2 in parallel, and is cleaned up 60 seconds after it finishes.
   - A6 (5 min) `use-context lab-kubeadm`. Install the `podinfo` chart as release `web` in namespace `helm-test` with 2 replicas, then upgrade it to 3 replicas and roll back to revision 1.
   - A7 (5 min) `use-context lab-k3s`. A Deployment `api` in `cfg` must read environment variables `DB_USER` and `DB_PASS` from a Secret `db` (create both). Make the pod restart pick up a changed password.
4. Log your times and misses, and save the set to `drills/exam/set-a.md` with solutions in `drills/solutions/exam/set-a.md`. Commit: `git add drills notes && git commit -m "drill: exam set A workloads"`.

:::details Reference solutions, set A
```bash
# A1
k create ns apps; k -n apps create deploy nginx-app --image=nginx:1.27 --replicas=3
k -n apps scale deploy nginx-app --replicas=5
k -n apps set image deploy/nginx-app nginx=nginx:1.28 && k -n apps rollout status deploy/nginx-app
# A2
k -n apps run multi --image=nginx:stable $do > multi.yaml
#   rename the container to web, add a second container sidecar with command [sleep, "3600"],
#   add volumes: [{name: shared, emptyDir: {}}] and a volumeMount /shared in both
# A3
printf 'mode=lab\nlevel=2\n' > /tmp/app.properties
k create ns cfg; k -n cfg create cm settings --from-file=/tmp/app.properties
#   pod with volumes: [{name: s, configMap: {name: settings}}], mount /etc/settings
# A4
k -n apps set resources deploy nginx-app --requests=cpu=100m
k -n apps autoscale deploy nginx-app --cpu-percent=65 --min=2 --max=8
# A5
k -n apps create job countdown --image=busybox:stable $do -- seq 5 -1 1 > job.yaml
#   spec: completions: 3, parallelism: 2, ttlSecondsAfterFinished: 60
# A6
helm repo add podinfo https://stefanprodan.github.io/podinfo
helm install web podinfo/podinfo -n helm-test --create-namespace --set replicaCount=2
helm upgrade web podinfo/podinfo -n helm-test --set replicaCount=3
helm rollback web 1 -n helm-test
# A7
k -n cfg create secret generic db --from-literal=DB_USER=app --from-literal=DB_PASS=one
k -n cfg create deploy api --image=nginx:stable $do > api.yaml
#   envFrom: [{secretRef: {name: db}}]
k -n cfg create secret generic db --from-literal=DB_USER=app --from-literal=DB_PASS=two $do | k apply -f -
k -n cfg rollout restart deploy api
```
:::

### Check yourself
- Can you type the whole shell setup from memory?
- Which A task went over budget, and what exactly slowed you down?
- How do you make env vars from a changed Secret reach running pods?

Docs: tips qref compl

## Day 2: Cluster architecture tasks
Goal: Finish a set of cluster administration tasks on lab-kubeadm inside their budgets.

### Learn (10 min)
- Cluster architecture is 25% of the exam. Its tasks are long but procedural: etcd backup, kubeadm upgrade steps, joining nodes, RBAC, and installing things with Helm or Kustomize. Procedures you've scripted are now ones you type by hand.
- The exam tells you which node to SSH to. Practise with `ssh lab@cp1` and remember to `exit` back to the base terminal before the next task.
- **How to learn this:**
  - **Anchor:** Cluster architecture tasks are procedures. Know the commands and check each result as you go.
  - **Inspect or break:** Run B1 without `--cacert` and read the error. Redo it until the four TLS flags come without thinking.
  - **Recall check:** Write the snapshot command and the worker-upgrade command list with no notes.
  - **Log it:** Log every flag or step you hesitated over in `notes/mistakes.md`.
  - **Next:** Day 3 covers the domain after it: services and networking.
- **Read more:** [Operating etcd clusters: backing up](https://kubernetes.io/docs/tasks/administer-cluster/configure-upgrade-etcd/#backing-up-an-etcd-cluster); [Certificate signing requests](https://kubernetes.io/docs/reference/access-authn-authz/certificate-signing-requests/)

### Do
1. Task set B, cluster architecture (45 minutes total):
   - B1 (7 min) `use-context lab-kubeadm`. On `cp1`, back up etcd to `/opt/etcd-backup.db` using the certificates in `/etc/kubernetes/pki/etcd`, and show the snapshot's revision and key count.
   - B2 (6 min) `use-context lab-kubeadm`. Create a ServiceAccount `ci-bot` in `ci` that can only `get`, `list` and `create` Deployments in `ci`. Show it can't delete them.
   - B3 (8 min) `use-context lab-kubeadm`. User `kim` (group `qa`) needs a certificate signed by the cluster: create the key and CSR, approve it through the API, and save the certificate to `/tmp/kim.crt`. Give group `qa` read access to pods in all namespaces.
   - B4 (6 min) `use-context lab-kubeadm`. Print the upgrade plan for the cluster and write the exact target version and the list of commands you'd run on a worker into `/tmp/upgrade-worker.txt`. Don't run the upgrade.
   - B5 (5 min) `use-context lab-kubeadm`. Which certificates on `cp1` expire first, and when? Write the answer to `/tmp/certs.txt`.
   - B6 (6 min) `use-context lab-kubeadm`. Install the CRD in `/tmp/crd.yaml` (use your week 11 Backup CRD), create one custom resource `weekly` with schedule `0 3 * * 0`, and list resources of that kind across all namespaces.
   - B7 (7 min) `use-context lab-kubeadm`. Using Kustomize, deploy `apps/web/overlays/lab-k3s` from your repo to lab-kubeadm in namespace `web-copy`, with the image tag overridden to `1.27`, without editing the overlay (write a new overlay that uses it as a base).
2. Break it on purpose: run B1 without `--cacert` and read the error. Then fix it by adding the flag, and say which file each of the three TLS flags points to.
3. Log times and misses, save the set to `drills/exam/set-b.md`, and commit: `git add drills notes && git commit -m "drill: exam set B cluster architecture"`.

:::details Reference solutions, set B
```bash
# B1
ssh lab@cp1
sudo ETCDCTL_API=3 etcdctl --endpoints=https://127.0.0.1:2379 \
  --cacert=/etc/kubernetes/pki/etcd/ca.crt --cert=/etc/kubernetes/pki/etcd/server.crt \
  --key=/etc/kubernetes/pki/etcd/server.key snapshot save /opt/etcd-backup.db
sudo etcdutl snapshot status /opt/etcd-backup.db -w table; exit
# B2
k create ns ci; k -n ci create sa ci-bot
k -n ci create role ci-bot --verb=get,list,create --resource=deployments.apps
k -n ci create rolebinding ci-bot --role=ci-bot --serviceaccount=ci:ci-bot
k auth can-i delete deployments -n ci --as=system:serviceaccount:ci:ci-bot   # no
# B3
openssl genrsa -out /tmp/kim.key 2048
openssl req -new -key /tmp/kim.key -subj "/CN=kim/O=qa" -out /tmp/kim.csr
# CertificateSigningRequest with signerName kubernetes.io/kube-apiserver-client, usages [client auth]
k certificate approve kim
k get csr kim -o jsonpath='{.status.certificate}' | base64 -d > /tmp/kim.crt
k create clusterrole pod-reader --verb=get,list,watch --resource=pods
k create clusterrolebinding qa-pod-reader --clusterrole=pod-reader --group=qa
# B4
ssh lab@cp1 'sudo kubeadm upgrade plan'
# worker: change repo minor; dnf install kubeadm-<v> --disableexcludes=kubernetes;
# kubeadm upgrade node; drain; dnf install kubelet kubectl; daemon-reload; restart kubelet; uncordon
# B5
ssh lab@cp1 'sudo kubeadm certs check-expiration'
# B6
k apply -f /tmp/crd.yaml && k get crd backups.lab.example.com
k get backups -A
# B7: new folder with kustomization.yaml:
#   resources: [../../path/to/apps/web/overlays/lab-k3s]
#   namespace: web-copy
#   images: [{name: docker.io/library/nginx, newTag: "1.27"}]
k create ns web-copy; k apply -k <new folder>
```
:::

### Check yourself
- Can you write the etcdctl snapshot command, all four TLS flags included, from memory?
- In B7, why does the outer overlay's `namespace` win?
- Which B task would you flag and come back to in the real exam?

Docs: etcd rbac csr kust

## Day 3: Services and networking tasks
Goal: Finish a networking set across both clusters inside its budgets, including the Gateway API.

### Learn (10 min)
- Networking tasks almost always need a test from a throwaway pod. Have both lines ready: `k run t --rm -it --image=busybox:stable --restart=Never -- wget -qO- -T2 URL` and the same with `nslookup NAME`.
- lab-k3s has a Gateway API implementation from week 5 (Envoy Gateway on port 8080), so use it for Gateway tasks. In the exam the task will name the GatewayClass or Gateway to use.
- **How to learn this:**
  - **Anchor:** Read the scoping words first: namespace, selector, port, direction. A network task is mostly those words.
  - **Inspect or break:** Add a dash before `podSelector` in C3 and see the policy change meaning. Test every result with a throwaway pod.
  - **Recall check:** Write a deny-all and an allow-from-namespace policy without the docs, then check them against the page.
  - **Log it:** Log each scoping word you misread in `notes/mistakes.md`.
  - **Next:** Day 4 combines storage with the biggest domain: troubleshooting.
- **Read more:** [Network policies](https://kubernetes.io/docs/concepts/services-networking/network-policies/); [Gateway API: HTTPRoute](https://gateway-api.sigs.k8s.io/reference/api-types/httproute/)

### Do
1. Task set C, services and networking (40 minutes total):
   - C1 (4 min) `use-context lab-kubeadm`. Expose Deployment `nginx-app` in `apps` as a NodePort Service `nginx-np` on port 80, node port 30808, and curl it from the Rocky host via `worker1`.
   - C2 (5 min) `use-context lab-kubeadm`. From a pod in `default`, find the IP and full DNS name of Service `nginx-np` and write both into `/tmp/dns.txt`.
   - C3 (7 min) `use-context lab-kubeadm`. In namespace `secure`, allow ingress to pods labelled `app=api` only from pods labelled `app=frontend` in namespace `web` on TCP 8080. Block all other ingress to `app=api`.
   - C4 (6 min) `use-context lab-k3s`. Create an Ingress `shop` in namespace `shop` for host `shop.lab.test`: `/api` to Service `api` port 80 and `/` to Service `front` port 80 (create both).
   - C5 (8 min) `use-context lab-k3s`. Create an HTTPRoute `canary` in namespace `net` attached to Gateway `lab-gw` for host `canary.lab.test` that sends 70% to `blue` and 30% to `green`. Prove the split with 20 requests.
   - C6 (5 min) `use-context lab-kubeadm`. A pod in namespace `secure` can't resolve any names since someone added a policy. Fix it without deleting the policy. (Set up a deny-all egress first.)
   - C7 (5 min) `use-context lab-kubeadm`. Create a headless Service `db` for a 3-replica StatefulSet `db` (create it, `nginx:stable`) and resolve `db-1.db.<ns>.svc.cluster.local` from a pod.
2. Save to `drills/exam/set-c.md` and commit: `git add drills notes && git commit -m "drill: exam set C networking"`.

:::details Reference solutions, set C
```bash
# C1
k -n apps expose deploy nginx-app --name=nginx-np --type=NodePort --port=80 $do > np.yaml
#   ports[0].nodePort: 30808, then apply; curl http://worker1:30808
# C2
k run t --rm -it --image=busybox:stable --restart=Never -- nslookup nginx-np.apps.svc.cluster.local
# C4
k create ingress shop -n shop --class=traefik --rule="shop.lab.test/api*=api:80" --rule="shop.lab.test/*=front:80"
```
```yaml C3
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: api-from-frontend, namespace: secure}
spec:
  podSelector: {matchLabels: {app: api}}
  policyTypes: [Ingress]
  ingress:
    - from:
        - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: web}}
          podSelector: {matchLabels: {app: frontend}}
      ports: [{protocol: TCP, port: 8080}]
```
```yaml C5
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata: {name: canary, namespace: net}
spec:
  parentRefs: [{name: lab-gw}]
  hostnames: ["canary.lab.test"]
  rules:
    - backendRefs:
        - {name: blue, port: 80, weight: 70}
        - {name: green, port: 80, weight: 30}
```
```yaml C6 (add alongside the deny)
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
:::

### Check yourself
- In C3, what changes if you put a dash before `podSelector`?
- How did you prove the 70/30 split in C5?
- Which docs page has a copyable NetworkPolicy, and how long did it take to find?

Docs: svc np gwhttp ing

## Day 4: Storage and troubleshooting tasks
Goal: Finish a storage and troubleshooting set inside its budgets, with troubleshooting done first rather than last.

### Learn (10 min)
- Troubleshooting is 30% of the exam, the biggest domain. Its tasks are open-ended, so set a hard budget, follow your day 1 method from week 12, and flag the task if you're stuck.
- For storage, know the PV and PVC example on the "Configure a Pod to Use a PersistentVolume for Storage" page; it has the hostPath PV, the claim and the pod in one place.
- **How to learn this:**
  - **Anchor:** Troubleshooting is 30% of the exam. Spend a fixed budget, follow the funnel, and flag if you pass it.
  - **Inspect or break:** Have `break.sh` choose the faults and run your funnel on each, with a hard timer.
  - **Recall check:** Say your funnel and the PV, PVC and pod binding chain, with no notes.
  - **Log it:** Log every fault whose layer you misjudged in `notes/mistakes.md`.
  - **Next:** Day 5 targets the misses that appear most often.
- **Read more:** [Troubleshooting clusters](https://kubernetes.io/docs/tasks/debug/debug-cluster/); [Persistent volumes: claims as volumes](https://kubernetes.io/docs/concepts/storage/persistent-volumes/#claims-as-volumes)

### Do
1. Prepare the breaks for D1 to D3 with `drills/breakfix/break.sh` (or ask someone), without looking at which ones it picked.
2. Task set D, troubleshooting and storage (50 minutes total):
   - D1 (8 min) `use-context lab-kubeadm`. Something is wrong with the cluster. Find it and fix it.
   - D2 (8 min) `use-context lab-kubeadm`. Something else is wrong. Find it and fix it.
   - D3 (8 min) `use-context lab-kubeadm`. Node `worker2` is `NotReady`. Make it Ready.
   - D4 (6 min) `use-context lab-kubeadm`. Create a PV `pv-archive` (2Gi, RWO, `Retain`, hostPath `/srv/archive`, class `archive`) and a claim `archive` in `apps` that binds to it, and use it in a pod `archiver`.
   - D5 (5 min) `use-context lab-kubeadm`. Expand the claim `shared` (create it first: 1Gi from `nfs-csi`) to 3Gi while a pod is using it.
   - D6 (5 min) `use-context lab-kubeadm`. The pod `logger` in `apps` keeps restarting (set it up with a command that exits non-zero after printing a message). Write the message it printed before its last crash to `/tmp/logger.txt`.
   - D7 (5 min) `use-context lab-kubeadm`. Write every pod in all namespaces that isn't `Running` or `Succeeded`, as `namespace/name`, to `/tmp/unhealthy.txt`.
3. Save to `drills/exam/set-d.md` and commit: `git add drills notes && git commit -m "drill: exam set D troubleshooting and storage"`.

:::details Reference solutions, set D
```bash
# D1 to D3: the method
k get nodes; k get pods -A | grep -v -E 'Running|Completed'
k describe node <n> | sed -n '/Conditions/,/Addresses/p'
ssh lab@<node> 'systemctl status kubelet containerd --no-pager; sudo journalctl -u kubelet -n 30 --no-pager'
ssh lab@cp1 'sudo crictl ps -a | grep -v Running'
k get events -A --sort-by=.lastTimestamp | tail -20
# D5
k -n apps patch pvc shared -p '{"spec":{"resources":{"requests":{"storage":"3Gi"}}}}'
# D6
k -n apps logs logger --previous > /tmp/logger.txt
# D7
k get pods -A --field-selector=status.phase!=Running,status.phase!=Succeeded \
  -o jsonpath='{range .items[*]}{.metadata.namespace}/{.metadata.name}{"\n"}{end}' > /tmp/unhealthy.txt
```
```yaml D4
apiVersion: v1
kind: PersistentVolume
metadata: {name: pv-archive}
spec:
  capacity: {storage: 2Gi}
  accessModes: [ReadWriteOnce]
  persistentVolumeReclaimPolicy: Retain
  storageClassName: archive
  hostPath: {path: /srv/archive}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: archive, namespace: apps}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: archive
  resources: {requests: {storage: 2Gi}}
```
:::

### Check yourself
- Did you stay inside the budget on D1 to D3, or chase one problem too long?
- A crash-looping pod still has phase `Running`. How would you catch those in D7 as well?
- What's the difference between `logs` and `logs --previous`?

Docs: dbgc pvpod dbgpod

## Day 5: Redo the weakest drills
Goal: Clear your backlog of slow and missed tasks from phases 2 and 3 and this week.

### Learn (10 min)
- Improvement comes from the misses, not from re-running tasks you already do well. Sort `notes/mistakes.md` by how often each mistake appears.
- For each repeated miss, write the one-line fix (a flag, a docs page, a YAML path) and drill only that until it's automatic.
- **How to learn this:**
  - **Anchor:** Repeated misses are the highest-value thing you have. Fix the pattern, not each instance.
  - **Inspect or break:** Count entries in `notes/mistakes.md` by theme and drill the top three under timed conditions.
  - **Recall check:** Do the docs race without hints and note every page that took over 20 seconds.
  - **Log it:** Update `notes/docs-map.md` and rank your top mistakes in `notes/mistakes.md`.
  - **Next:** Day 6 tests the whole set in one two-hour sitting.
- **Read more:** [Kubernetes documentation home](https://kubernetes.io/docs/home/); [kubectl quick reference](https://kubernetes.io/docs/reference/kubectl/quick-reference/)

### Do
1. List your ten slowest or missed tasks across `drills/` (phases 2 and 3 and sets A to D).
2. Run them in a random order, docs only, with the original budgets. Anything still over budget goes on a list for week 14.
3. Docs race, 20 seconds each: "etcd backup", "kubeadm upgrade", "pod security context", "service account token", "taint", "persistent volume hostPath", "network policy", "liveness probe", "ingress tls", "gateway httproute".
4. Write `notes/docs-map.md` entries for any page that took longer than 20 seconds.
5. Break it on purpose: for your worst drill, redo it with the one thing you rely on removed (the `$do` variable, or the docs), and note what the drill needs to teach you.
6. Commit: `git add drills notes && git commit -m "drill: weakest tasks retake"`.

:::details Stuck? Reference docs pages for the race
- etcd backup: Operating etcd clusters for Kubernetes, section Backing up an etcd cluster
- kubeadm upgrade: Upgrading kubeadm clusters
- pod security context: Configure a Security Context for a Pod or Container
- service account token: Configure Service Accounts for Pods
- taint: Taints and Tolerations
- persistent volume hostPath: Configure a Pod to Use a PersistentVolume for Storage
- network policy: Network Policies
- liveness probe: Configure Liveness, Readiness and Startup Probes
- ingress tls: Ingress, section TLS
- gateway httproute: Gateway API HTTPRoute (the Gateway API site is allowed for the CKA)
:::

### Check yourself
- Which three mistakes appear most often in your notes?
- Is there any task type you still can't start without the docs?

Docs: kdocs qref tips

## Day 6 (weekend): A full two-hour mock
Goal: Sit a two-hour mock exam of 17 mixed tasks under exam conditions, then review every miss. Allow about 3.5 hours.

### Learn (10 min)
- The Linux Foundation says the exam has 15 to 20 performance-based tasks and a 66% passing score for the CKA; check its pages again when you book. A mock of 17 tasks in two hours is about 7 minutes a task.
- Order matters: quick, certain tasks first; flag the long ones; don't leave troubleshooting to the last minutes.
- **How to learn this:**
  - **Anchor:** A mock is a measurement. Honest marking and a precise review are worth more than a high score.
  - **Inspect or break:** Make the mock tasks differ from your drills by changing names, ports and numbers. Pre-break two of the troubleshooting tasks.
  - **Recall check:** At the end, from memory, list which domain cost you most points and why.
  - **Log it:** Log each miss with its category (knowledge, speed, reading, verification) in `notes/mistakes.md`.
  - **Next:** Week 14 swaps your own tasks for simulator sessions.
- **Read more:** [CKA exam page (Linux Foundation)](https://training.linuxfoundation.org/certification/certified-kubernetes-administrator-cka/); [Important instructions: CKA and CKAD](https://docs.linuxfoundation.org/tc-docs/certification/tips-cka-and-ckad)

### Do
1. Build the mock from your drills: 5 troubleshooting, 4 cluster architecture, 3 networking, 3 workloads and scheduling, 2 storage, reworded and with new names and numbers so they aren't memorised. Write them in `drills/exam/mock-1.md` with a weight per task (troubleshooting tasks weigh more), and prepare any breaks needed.
2. Sit it in one go: open the phase 4 page timer, press Start, and press Next task after each one. No notes; kubernetes.io docs only.
3. Mark it honestly: a task counts only if its result verifies. Work out a weighted score.
4. Review every task you missed or ran slowly: why, and the faster way. Add each to `notes/mistakes.md`.
5. Write `notes/week-13.md` with the score and the review, then commit, push, open a pull request with what you learned, and merge it:
   ```bash
   git add . && git commit -m "drill: mock exam 1 and review" && git push -u origin phase-04/week-13-speed
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Stuck? Reference mock layout and scoring
```text
Domain (weight)                 Tasks   Suggested task weights
Troubleshooting (30)            5       6 each
Cluster architecture (25)       4       6, 6, 6, 7
Services and networking (20)    3       6, 7, 7
Workloads and scheduling (15)   3       5 each
Storage (10)                    2       5 each
```
Score each task as full, partial or zero only if its result verifies, add the weights, and aim for the weighted total to clear the pass mark (66%, per the Linux Foundation) with room to spare. Per-domain totals show where you lost points.
:::

### Check yourself
- What was your weighted score, and which domain lost the most points?
- How many tasks did you flag, and did you get back to them?
- What will you do differently in the first killer.sh session next week?

Docs: cka tips hand
