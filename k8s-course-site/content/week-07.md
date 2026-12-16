---
week: 7
phase: 2
title: Mixed drills and the phase 2 gate
short: Mixed drills
cluster: lab-k3s
branch: phase-02/week-07-drills
summary: Write 20 or so small tasks across all five areas, each phrased like an exam question, and time yourself on each. Put them in `drills/` with your solutions.
lede: No new topics this week. You turn four weeks of labs into twenty exam-style tasks with time budgets, run them until you beat the clock, and finish with the phase 2 gate.
links: qref cur tips kdocs
---
Each task below has a time budget and a collapsed solution. Do the task first with only the kubernetes.io docs open, verify the result, then compare. Write every task into `drills/` in your own words: by week 13 you'll have a bank of them.

### How to drill
- Start each task with the context line, as the exam does: `kubectl config use-context lab-k3s`.
- Run a timer per task. Over budget counts as a miss, even if you finish.
- Verify the outcome (pods Running, curl works, claim Bound), not just that the command succeeded.
- Log every miss in `notes/mistakes.md` with the reason and the faster way.

## Day 1: Set up the drill kit, then workload tasks
Goal: A repeatable drill setup (context, namespace reset, timer, task files) and the first five tasks done inside their budgets.

### Learn (15 min)
- The exam is a list of independent tasks, each on a named cluster and often a named namespace. Getting the context or namespace wrong scores zero however good the work is.
- A drill file needs four parts: the task text, the time budget, how to check it, and your solution. Keep the solution in a separate file so you can't glance at it.
- Imperative commands plus `$do` are the fast path for anything with a generator. Know the ones without a generator (PV, PVC, NetworkPolicy, StorageClass, DaemonSet, HPA with `behavior`) and where their docs examples are.
- **How to learn this:**
  - **Anchor:** Exam scoring depends on the right context and namespace first, then the right object; a drill kit removes that risk.
  - **Break it:** Run a task in the wrong namespace on purpose, and see how the check misses it. Then build the reset script and use it each time.
  - **Recall:** Recite the four parts of a drill file and the generator commands you can use.
  - **Log in `notes/mistakes.md`:** Each task that went over budget and the reason.
  - **Next:** Day 2 applies the kit to scheduling and resources.
- **Tutorial (optional):** [kubectl Quick Reference](https://kubernetes.io/docs/reference/kubectl/quick-reference/). Go to: Kubectl autocomplete, then Kubectl context and configuration. Why: the official shell setup lines for completion and aliases, to compare with your drill kit. About 10 min.

### Do
1. Start the branch, name the K3s context like an exam cluster, and create the drill folders:
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-02/week-07-drills
   kubectl config rename-context default lab-k3s
   kubectl config get-contexts
   mkdir -p drills/cka-core drills/solutions/cka-core drills/gates
   ```
2. Write a small reset helper that gives each task a clean namespace:
   ```bash
   cat > drills/reset.sh <<'EOF'
   #!/bin/bash
   # usage: drills/reset.sh <namespace>   recreate a namespace and switch to it
   kubectl config use-context lab-k3s >/dev/null
   kubectl delete ns "$1" --ignore-not-found --wait=true
   kubectl create ns "$1" && kubectl config set-context --current --namespace="$1"
   EOF
   chmod +x drills/reset.sh
   ```
3. Do tasks 1 to 5. Before each, run `drills/reset.sh t<N>` and start a timer.
   - Task 1 (4 min): Create a Deployment `frontend` in namespace `t1` with image `nginx:1.27`, 3 replicas, and container port 80. Then update it to `nginx:1.28` and record the change cause `upgrade`.
   - Task 2 (3 min): The Deployment `frontend` is broken after an update. Roll it back to the previous revision. (Set it up first: update to `nginx:0.0-bad`.)
   - Task 3 (5 min): In `t3`, create a ConfigMap `app-config` with `COLOR=blue` and `SIZE=large`, and a pod `config-pod` (image `busybox:stable`, command `sleep 3600`) that loads both keys as environment variables.
   - Task 4 (5 min): In `t4`, create a Secret `db-creds` with `user=admin` and `pass=Sup3r`, and mount it read-only at `/etc/db` in a pod `db-client` (image `busybox:stable`, `sleep 3600`).
   - Task 5 (6 min): In `t5`, create a CronJob `cleanup` that runs `echo cleaning` every 15 minutes with image `busybox:stable`, keeps 3 successful and 1 failed Job, and never runs two at once. Trigger one run by hand.
4. For each task, write `drills/cka-core/0N-name.md` (task, budget, check) and `drills/solutions/cka-core/0N-name.md` (your solution and time).
5. Commit: `git add drills && git commit -m "drill: kit and workload tasks 1 to 5"`.

:::details Reference solutions, tasks 1 to 5
```bash
# 1
k create deploy frontend --image=nginx:1.27 --replicas=3 --port=80
k set image deploy/frontend nginx=nginx:1.28
k annotate deploy/frontend kubernetes.io/change-cause=upgrade
k rollout status deploy/frontend
# 2
k rollout history deploy/frontend
k rollout undo deploy/frontend
k rollout status deploy/frontend
# 3
k create cm app-config --from-literal=COLOR=blue --from-literal=SIZE=large
k run config-pod --image=busybox:stable $do -- sleep 3600 > p.yaml
#   add under the container:  envFrom: [{configMapRef: {name: app-config}}]
k apply -f p.yaml && k exec config-pod -- env | grep -E 'COLOR|SIZE'
# 4
k create secret generic db-creds --from-literal=user=admin --from-literal=pass=Sup3r
#   volumes: [{name: creds, secret: {secretName: db-creds}}]
#   volumeMounts: [{name: creds, mountPath: /etc/db, readOnly: true}]
k exec db-client -- cat /etc/db/user
# 5
k create cronjob cleanup --image=busybox:stable --schedule="*/15 * * * *" $do -- echo cleaning > c.yaml
#   spec: concurrencyPolicy: Forbid, successfulJobsHistoryLimit: 3, failedJobsHistoryLimit: 1
k apply -f c.yaml && k create job cleanup-manual --from=cronjob/cleanup
```
:::

### Check yourself
- Which of today's tasks did you finish over budget, and was the cause typing, docs, or knowledge?
- What's the first command you type for every task?
- Which objects have no `kubectl create` generator?

Docs: qref kconv rollout

## Day 2: Scheduling and resource tasks
Goal: Five scheduling and resource tasks inside their budgets.

### Learn (10 min)
- Scheduling tasks reward knowing the exact YAML path: `spec.affinity.nodeAffinity.requiredDuringSchedulingIgnoredDuringExecution.nodeSelectorTerms[].matchExpressions[]`. Use `kubectl explain pod.spec.affinity --recursive` if your memory slips.
- Read every task twice for the hidden requirement: "only on", "must not", "at most one per node" each map to a different construct.
- **How to learn this:**
  - **Anchor:** Each phrase in a task ("only on", "must not", "at most one per node") maps to a single construct.
  - **Break it:** Rewrite a task so it has the opposite meaning and see which construct changes.
  - **Recall:** Write the full YAML path for a node affinity rule from memory.
  - **Log in `notes/mistakes.md`:** The wording you misread and the construct you chose instead.
  - **Next:** Day 3 does the same for networking.

### Do
1. Run `export NODE=$(kubectl get nodes -o jsonpath='{.items[0].metadata.name}')`, then do tasks 6 to 10 with a reset and timer each.
   - Task 6 (4 min): Label the node `env=prod`. Create a pod `prod-web` (image `nginx:stable`) that can only run on nodes labelled `env=prod`.
   - Task 7 (6 min): Create a Deployment `spread` with 3 replicas that prefers not to put two of its pods on the same node, but still runs all replicas on a one-node cluster.
   - Task 8 (5 min): Taint the node `app=critical:NoSchedule`. Create a pod `critical` that runs anyway, and show that a normal pod stays Pending. Remove the taint afterwards.
   - Task 9 (5 min): In namespace `t9`, set a LimitRange so containers without limits get a memory limit of `200Mi` and a memory request of `100Mi`, and prove it on a new pod.
   - Task 10 (6 min): Create a DaemonSet `node-agent` in `kube-system` with image `busybox:stable` running `sleep infinity`, requesting 10m CPU, that tolerates every taint.
2. Write tasks and solutions into `drills/` as yesterday. Clean up the taint and labels.
3. Commit: `git add drills && git commit -m "drill: scheduling tasks 6 to 10"`.

:::details Reference solutions, tasks 6 to 10
```yaml task 6 (pod spec excerpt)
nodeSelector:
  env: prod
```
```yaml task 7 (spec.template.spec excerpt)
affinity:
  podAntiAffinity:
    preferredDuringSchedulingIgnoredDuringExecution:
      - weight: 100
        podAffinityTerm:
          labelSelector:
            matchLabels: {app: spread}
          topologyKey: kubernetes.io/hostname
```
```yaml task 8 (pod spec excerpt)
tolerations:
  - {key: app, operator: Equal, value: critical, effect: NoSchedule}
```
```yaml task 9
apiVersion: v1
kind: LimitRange
metadata: {name: mem-defaults, namespace: t9}
spec:
  limits:
    - type: Container
      default: {memory: 200Mi}
      defaultRequest: {memory: 100Mi}
```
```yaml task 10
apiVersion: apps/v1
kind: DaemonSet
metadata: {name: node-agent, namespace: kube-system}
spec:
  selector: {matchLabels: {app: node-agent}}
  template:
    metadata: {labels: {app: node-agent}}
    spec:
      tolerations: [{operator: Exists}]
      containers:
        - name: agent
          image: busybox:stable
          command: ["sleep", "infinity"]
          resources: {requests: {cpu: 10m}}
```
:::

### Check yourself
- How do you prove a "prefers" rule works on a one-node cluster?
- What does `operator: Exists` with no key tolerate?
- Where would you check that a LimitRange default was applied?

Docs: assign taint lr ds

## Day 3: Networking tasks
Goal: Five networking tasks inside their budgets.

### Learn (10 min)
- Networking tasks are verified from a throwaway pod: `k run tmp --rm -it --image=busybox:stable --restart=Never -- wget -qO- -T 2 http://svc.ns`. Keep that line in muscle memory.
- For NetworkPolicy tasks, write the test for "allowed" and the test for "blocked" before you write the policy, so you know what done looks like.
- **How to learn this:**
  - **Anchor:** Verify every networking task from a throwaway pod, with the test written before the fix.
  - **Break it:** Write the blocked-and-allowed tests first, then run them before and after your policy.
  - **Recall:** Type the throwaway-pod test command with no notes.
  - **Log in `notes/mistakes.md`:** Any task where the test passed but the setup was wrong, and why.
  - **Next:** Day 4 moves to storage and the 30% troubleshooting domain.

### Do
1. Do tasks 11 to 15 with a reset and timer each.
   - Task 11 (3 min): In `t11`, expose an existing Deployment `api` (create it: `nginx:stable`, 2 replicas) on a ClusterIP Service `api-svc` port 8080 to container port 80, and prove it answers from another pod.
   - Task 12 (4 min): Expose the same Deployment as a NodePort Service `api-np` on node port 31000.
   - Task 13 (6 min): Create an Ingress `api-ing` for host `api.example.test` that sends `/` to `api-svc` port 8080, using the `traefik` class. Prove it with `curl -H 'Host: api.example.test' http://127.0.0.1/`.
   - Task 14 (8 min): In `t14`, pods labelled `role=db` must only accept traffic on TCP 5432 from pods labelled `role=api` in the same namespace. Everything else to `role=db` is blocked.
   - Task 15 (7 min): In namespace `t15`, block all egress from all pods except DNS, and prove a pod can resolve `kubernetes.default` but not fetch `http://api-svc.t11:8080`.
2. Write them into `drills/` and commit: `git add drills && git commit -m "drill: networking tasks 11 to 15"`.

:::details Reference solutions, tasks 11 to 15
```bash
# 11
k create deploy api --image=nginx:stable --replicas=2
k expose deploy api --name=api-svc --port=8080 --target-port=80
k run tmp --rm -it --image=busybox:stable --restart=Never -- wget -qO- -T 2 http://api-svc:8080
# 12
k expose deploy api --name=api-np --type=NodePort --port=80 $do > np.yaml
#   add nodePort: 31000 under ports[0], then: k apply -f np.yaml
# 13
k create ingress api-ing --class=traefik --rule="api.example.test/*=api-svc:8080"
```
```yaml task 14
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: db-from-api, namespace: t14}
spec:
  podSelector: {matchLabels: {role: db}}
  policyTypes: [Ingress]
  ingress:
    - from:
        - podSelector: {matchLabels: {role: api}}
      ports:
        - {protocol: TCP, port: 5432}
```
```yaml task 15
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: egress-dns-only, namespace: t15}
spec:
  podSelector: {}
  policyTypes: [Egress]
  egress:
    - to:
        - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: kube-system}}
          podSelector: {matchLabels: {k8s-app: kube-dns}}
      ports:
        - {protocol: UDP, port: 53}
        - {protocol: TCP, port: 53}
```
:::

### Check yourself
- In task 14, why is a single policy selecting `role=db` enough to block everything else?
- In task 15, why must the DNS rule name both UDP and TCP?
- Which of these could you verify without a throwaway pod?

Docs: svc ing np dbgsvc

## Day 4: Storage and troubleshooting tasks
Goal: Five storage and troubleshooting tasks inside their budgets, including two you break for yourself first.

### Learn (10 min)
- Troubleshooting is 30% of the exam. The loop is always the same: `get` to see the state, `describe` for events, `logs` (with `--previous` for a crashed container), then fix the object that's actually wrong.
- Exit codes help: 1 is an application error, 137 is a kill (often OOM), 143 is SIGTERM. `kubectl get pod -o jsonpath='{.status.containerStatuses[0].lastState}'` shows the last one.
- **How to learn this:**
  - **Anchor:** Troubleshooting is one loop: `get`, `describe`, `logs --previous`, then fix the object that is actually wrong ([debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/)).
  - **Break it:** Break something yourself first, then solve it as if it were someone else's, using only the loop.
  - **Recall:** Say what exit codes 1, 137 and 143 mean.
  - **Log in `notes/mistakes.md`:** Each fault as symptom, command that revealed it, then fix.
  - **Next:** Day 5 reduces your slowest tasks.
- **Tutorial (optional):** [Debug Pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/). Go to: My pod stays pending, then My pod is crashing or otherwise unhealthy. Why: the official causes and fixes for Pending, Waiting and crashing pods. About 15 min.

### Do
1. Do tasks 16 to 20 with a reset and timer each. For 18 to 20, run the setup line first, then start the timer.
   - Task 16 (6 min): Create a PV `pv-data` (1Gi, RWO, hostPath `/srv/k8s-pv/data`, class `manual`, `Retain`) and a claim `pvc-data` in `t16` that binds to it. Mount it at `/data` in a pod `data-pod`.
   - Task 17 (4 min): Create a claim `fast` in `t17` for 500Mi from the `nfs-csi` class, `ReadWriteMany`, and expand it to 1Gi.
   - Task 18 (5 min): Setup: `k run crash --image=busybox:stable -- sh -c 'echo starting; exit 3'`. Task: find out why the pod `crash` keeps restarting and what it printed before it died.
   - Task 19 (5 min): Setup: `k create deploy web --image=nginx:stable && k expose deploy web --port=80 && k patch svc web -p '{"spec":{"selector":{"app":"wbe"}}}'`. Task: the Service `web` doesn't answer. Fix it.
   - Task 20 (6 min): Setup: `k run hungry --image=polinux/stress --restart=Never $do -- stress --vm 1 --vm-bytes 250M --vm-hang 1 > h.yaml`, add a 100Mi memory limit and apply. Task: the pod `hungry` won't stay up. Find the reason and make it run without changing what it does.
2. Fix your oldest break/fix scenario in `drills/breakfix/` without notes.
3. Write tasks and solutions into `drills/`, then commit: `git add drills && git commit -m "drill: storage and troubleshooting tasks 16 to 20"`.

:::details Reference solutions, tasks 16 to 20
```bash
# 16: PV with storageClassName: manual and hostPath, claim with the same class and RWO, then a pod
k get pv,pvc -n t16       # both Bound
# 17
k patch pvc fast -p '{"spec":{"resources":{"requests":{"storage":"1Gi"}}}}'
k get pvc fast            # CAPACITY 1Gi once resized
# 18
k get pod crash           # CrashLoopBackOff
k logs crash --previous   # "starting"
k get pod crash -o jsonpath='{.status.containerStatuses[0].lastState.terminated.exitCode}'   # 3
# 19
k get endpointslices -l kubernetes.io/service-name=web   # no endpoints
k get pods --show-labels                                 # app=web
k patch svc web -p '{"spec":{"selector":{"app":"web"}}}'
# 20
k describe pod hungry | grep -A3 'Last State'            # OOMKilled, exit code 137
# raise the memory limit above 250Mi (for example 300Mi): delete and recreate the pod
# from h.yaml with the new limit, because a pod's resources can't be edited in place
```
:::

### Check yourself
- What does exit code 137 tell you, and where do you see it?
- Why can't you edit a running pod's memory limit with `kubectl edit`?
- A Service has no endpoints. Name your first two commands.

Docs: dbgpod dbgsvc pv

## Day 5: Redo the slow ones and drill the docs
Goal: Bring every task inside its budget, and find any docs page in under 30 seconds.

### Learn (10 min)
- Speed comes from removing hesitation, not typing faster. For each slow task, find the specific pause (which field, which page) and fix that one thing.
- The kubernetes.io search works best with object names and short phrases: "networkpolicy", "persistent volume", "taint", "configure liveness", "assign pods nodes".
- **How to learn this:**
  - **Anchor:** Speed is removing hesitation at a specific step, not typing faster.
  - **Break it:** Redo your slowest five tasks and time each pause separately.
  - **Recall:** Open the right docs page for any object in under 30 seconds.
  - **Log in `notes/mistakes.md`:** The pause that cost the most time on each redo.
  - **Next:** Day 6 is the gate, so the log is your final review list.

### Do
1. Re-run every task you missed or finished over budget this week, in random order: `ls drills/cka-core | shuf`.
2. Docs race: for each term, open kubernetes.io/docs, search, and reach a copyable YAML example. Target 30 seconds each: NetworkPolicy, PersistentVolume with hostPath, pod with node affinity, toleration, liveness probe, HPA `autoscaling/v2`, CronJob, Ingress with TLS, ConfigMap as volume, StatefulSet.
3. Write a "where things are" list in `notes/docs-map.md`: each term and the page title where the example sits.
4. Add three more tasks of your own (21 to 23) for the areas you were slowest in, with budgets and solutions.
5. Commit: `git add drills notes && git commit -m "drill: retakes, docs map and tasks 21 to 23"`.

### Check yourself
- Which three tasks are still over budget, and what exactly slows you down on each?
- Can you name the docs page for a NetworkPolicy example without searching?

Docs: kdocs qref cur

## Day 6 (weekend): The phase 2 gate
Goal: Pass a mixed set of timed tasks from all five areas using only `kubectl` and the official docs, then merge the week and tag `phase-02-complete`. Allow about 3 hours.

### Learn (10 min)
- The gate: complete a mixed set of tasks from these domains using only `kubectl` and the official docs, and finish each one inside the time you gave it.
- Pick tasks you haven't done in exactly this form: reword them, change names and numbers, or ask someone to choose them for you.
- **How to learn this:**
  - **Anchor:** The gate repeats the exam conditions: mixed tasks, strict budgets, only the docs.
  - **Break it:** Run tasks you have not seen in exactly this form, reworded with new names and numbers.
  - **Recall:** Complete the whole set without notes and compare each time with its budget.
  - **Log in `notes/mistakes.md`:** The tasks that fail the gate and why, as the list for phase 3.
  - **Next:** Phase 3 starts the multi-node kubeadm lab with this foundation.

### Do
1. Prepare a fresh cluster state so nothing from the week helps you: delete all `t*` namespaces (`kubectl get ns -o name | grep '/t[0-9]' | xargs kubectl delete`).
2. Choose 12 tasks: 3 workloads, 3 scheduling, 3 networking, 2 storage, 1 troubleshooting. Shuffle them, reword them, and write the list with budgets into `drills/gates/phase-02.md` (budgets add up to about 70 minutes).
3. Run them in one sitting with a timer, only `kubectl` and kubernetes.io docs. Use the CKA practice timer on the phase 4 page if you like: press Next task as you finish each.
4. Mark each task pass or fail. A task passes if the result verifies and it finished inside its budget.
5. If any task fails, fix the gap, pick a new task from the same area, and re-run just those. The gate passes when every area is green.
6. Write `notes/week-07.md` with your times, then commit, push, open a pull request with what you learned in phase 2, merge it, and tag:
   ```bash
   cd ~/k8s-lab
   git add . && git commit -m "drill: phase 2 gate run" && git push -u origin phase-02/week-07-drills
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   git tag -a phase-02-complete -m "Phase 2 gate: timed tasks, no notes"
   git push origin phase-02-complete
   ```
7. Next week moves to lab-kubeadm. Check the Rocky host has room: at least 40 GB RAM and 10 CPU threads free for three VMs (more later), and confirm virtualisation with `sudo virt-host-validate qemu`.

### Check yourself
- Which area had the most failed or slow tasks, and what's your plan for it in week 13?
- Did you verify every result, or did you trust a command's output?
- Is `phase-02-complete` on the merge commit in `main`?

Docs: cka cur tips
