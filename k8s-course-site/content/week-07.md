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
No new topics this week. Weeks 3 to 6 taught you the pieces; this week turns them into speed and reliability. The reason is the exam (and real life): knowing how a thing works is not the same as doing it correctly, from a cold start, in five minutes, with only the documentation. Each day gives you a short refresher on the ideas the tasks use, then five tasks, each with a time budget and a worked answer that explains the reasoning, not just the commands.

Each task below has a time budget and a collapsed solution. Do the task first with only the kubernetes.io docs open, verify the result, then compare. Write every task into `drills/` in your own words: by week 13 you'll have a bank of them.

Each day has the same shape as before: **Learn** (a short refresher on what the tasks need), **Do** (the tasks), **Check yourself** (answers hidden until you click). If a day needs a page on another website, a box at the top of the day says so in bold. Links at the bottom are optional extras.

### How to drill
- Start each task with the context line, as the exam does: `kubectl config use-context lab-k3s`.
- Run a timer per task. Over budget counts as a miss, even if you finish.
- Verify the outcome (pods Running, curl works, claim Bound), not just that the command succeeded.
- Log every miss in `notes/mistakes.md` with the reason and the faster way.

### This week's git habit
- Every day ends with a commit on the branch `phase-02/week-07-drills`; the weekend merges it and tags `phase-02-complete`.
- Task and solution files go in `drills/cka-core/` and `drills/solutions/cka-core/`, never only in your head.

## Day 1: Set up the drill kit, then workload tasks
Goal: A repeatable drill setup (context, namespace reset, timer, task files) and the first five tasks done inside their budgets.

:::note
**Outside reading needed today: none.** Everything is on this page. The kubectl quick reference at the bottom is an optional extra.
:::

### Learn (15 min)

#### How the exam is shaped
The CKA is a list of independent tasks. Each says which **cluster** to use (a `kubectl config use-context ...` line you must run first), often which **namespace**, and what to build or fix. A task is marked on the end result in the cluster. Two consequences:
- If you do perfect work in the wrong context or namespace, you score zero for that task. The first thing to type every time is the context line, and the namespace goes on every command (or you set it as your default for the task).
- Nobody is checking how you did it. Faster routes, including generators and copy-paste from the docs, are fine.

#### Your drill kit
Four tools make practice realistic:
1. **A context named like an exam cluster.** You renamed K3s's `default` context to `lab-k3s` in week 1, so the first line of every task, `kubectl config use-context lab-k3s`, matches the real exam's style. Today you check that the name is still in place.
2. **A reset script** that deletes and recreates a clean namespace for each task, so leftovers never help you.
3. **A timer**, so "over budget" is a fact, not a feeling.
4. **A drill file format** with four parts: the task text, the time budget, how to check it, and your solution. Keep the solution in a **separate file** so you cannot glance at it while practising.

#### The speed ideas this day uses
- **Generators.** `kubectl create deploy`, `create cm`, `create secret`, `create cronjob`, `run` can write YAML for you with `$do` (the `--dry-run=client -o yaml` shortcut from week 2; the answers also use `k` for `kubectl`). You then edit only the part the generator cannot express.
- **Things without a generator** (so you copy from the docs): PersistentVolume, PersistentVolumeClaim, StorageClass, NetworkPolicy, DaemonSet, HPA with `behavior`, LimitRange. Know which docs page holds each example.
- **The verify habit.** Every task ends with one command that proves the result: `rollout status`, `exec ... env`, `get ... -o wide`.

#### A drill file, annotated
```text drills/cka-core/01-frontend.md
# Task 1 (4 min)
Context:  kubectl config use-context lab-k3s ; namespace t1
Task:     Create a Deployment "frontend" with image nginx:1.27, 3 replicas,
          container port 80. Update it to nginx:1.28 and record the change
          cause "upgrade".
Check:    kubectl -n t1 rollout history deploy/frontend    (revision 2, cause "upgrade")
          kubectl -n t1 get deploy frontend                (3/3 ready)
# the solution lives in drills/solutions/cka-core/01-frontend.md, NOT here
```

#### Words you just met
| Word | Meaning |
|---|---|
| Context | A saved bundle of cluster, user and default namespace in your kubeconfig |
| Generator | A `kubectl create/run ... $do` command that writes YAML for you |
| Budget | The time you allow yourself for one task |
| Gate | A final timed run that decides whether you move on (day 6) |

### Do
1. **Start the branch, check the context name, and create the drill folders.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-02/week-07-drills
   kubectl config get-contexts
   mkdir -p drills/cka-core drills/solutions/cka-core drills/gates
   ```
   You should see a context table with `lab-k3s` marked `*` (current). If it shows `default` instead (you skipped the rename in week 1, or copied `k3s.yaml` over your kubeconfig again since), rename it now and check again:
   ```bash
   kubectl config rename-context default lab-k3s
   kubectl config get-contexts
   ```
   If your K3s context has some other name, use that name in place of `default`. If `git pull` complains about no tracking information, set the upstream once and pull again:
   ```bash
   git push -u origin main
   ```

2. **Write the reset helper and a timer.** The reset script gives each task a clean namespace; the `tm` function times you:
   ```bash
   cat > drills/reset.sh <<'EOF'
   #!/bin/bash
   # usage: drills/reset.sh <namespace>   recreate a namespace and switch to it
   kubectl config use-context lab-k3s >/dev/null
   kubectl delete ns "$1" --ignore-not-found --wait=true
   kubectl create ns "$1" && kubectl config set-context --current --namespace="$1"
   EOF
   chmod +x drills/reset.sh
   cat >> ~/.bashrc <<'EOF'
   tm() { local s=$(date +%s); read -r -p "Timer running. Press Enter when done: "; echo "elapsed: $(( $(date +%s) - s )) s"; }
   EOF
   source ~/.bashrc
   ```
   Test the script and the timer:
   ```bash
   drills/reset.sh t0
   tm
   ```
   The script should print `namespace/t0 created` and `Context "lab-k3s" modified.` For `tm`, wait two seconds and press Enter: it prints `elapsed: 2 s`. (Anything that works is fine; a phone timer is also fine.) Delete the test namespace:
   ```bash
   kubectl delete ns t0
   ```

3. **Break it on purpose: the wrong namespace.** This is the exam's most expensive mistake, so feel it once. Run a task in the wrong place and see how the check misses it:
   ```bash
   drills/reset.sh t1
   kubectl -n default create deploy frontend --image=nginx:1.27 --replicas=3
   kubectl get deploy
   ```
   `get deploy` shows `No resources found in t1 namespace.` The work exists, but not where the task wanted it. In the exam that is a zero. Clean it up:
   ```bash
   kubectl -n default delete deploy frontend
   ```
   Lesson: run `drills/reset.sh tN` (or set the namespace) first, every time.

4. **Do tasks 1 to 5.** Before each task run `drills/reset.sh t<N>` (a fresh namespace) and start `tm`. Docs only. Do not look at the answers until you have a result and have verified it.
   - Task 1 (4 min): Create a Deployment `frontend` in namespace `t1` with image `nginx:1.27`, 3 replicas, and container port 80. Then update it to `nginx:1.28` and record the change cause `upgrade`.
   - Task 2 (3 min): In `t1` (no reset: it reuses task 1's Deployment), the Deployment `frontend` is broken after an update. Roll it back to the previous revision. (Set it up first: update to `nginx:0.0-bad`.)
   - Task 3 (5 min): In `t3`, create a ConfigMap `app-config` with `COLOR=blue` and `SIZE=large`, and a pod `config-pod` (image `busybox:stable`, command `sleep 3600`) that loads both keys as environment variables.
   - Task 4 (5 min): In `t4`, create a Secret `db-creds` with `user=admin` and `pass=Sup3r`, and mount it read-only at `/etc/db` in a pod `db-client` (image `busybox:stable`, `sleep 3600`).
   - Task 5 (6 min): In `t5`, create a CronJob `cleanup` that runs `echo cleaning` every 15 minutes with image `busybox:stable`, keeps 3 successful and 1 failed Job, and never runs two at once. Trigger one run by hand.

5. **Write each task down.** For each, create `drills/cka-core/0N-name.md` (task, budget, check) and `drills/solutions/cka-core/0N-name.md` (your solution and the time you took). Use the annotated example above as the template. Mark any task you did not finish in budget, and why, in `notes/mistakes.md`.

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add drills notes && git commit -m "drill: kit and workload tasks 1 to 5"
   ```

:::details Worked answers, tasks 1 to 5 (with the reasoning)
```bash
# Task 1: the generator creates the Deployment; set image changes the pod template,
# which triggers a rolling update and a new revision (week 3). The container is named
# "nginx" because kubectl names it after the image.
k create deploy frontend --image=nginx:1.27 --replicas=3 --port=80
k set image deploy/frontend nginx=nginx:1.28
k annotate deploy/frontend kubernetes.io/change-cause=upgrade
k rollout status deploy/frontend
k rollout history deploy/frontend        # revision 2 should show CHANGE-CAUSE upgrade

# Task 2: break it first, then roll back
k set image deploy/frontend nginx=nginx:0.0-bad   # pods go ErrImagePull, rollout stalls
k rollout history deploy/frontend
k rollout undo deploy/frontend                    # back to the previous (working) revision
k rollout status deploy/frontend

# Task 3: no generator can attach envFrom to a pod, so generate a pod and edit it
k create cm app-config --from-literal=COLOR=blue --from-literal=SIZE=large
k run config-pod --image=busybox:stable $do -- sleep 3600 > p.yaml
k apply -f p.yaml                        # after adding envFrom under the container (below)
k exec config-pod -- env | grep -E 'COLOR|SIZE'
```
```yaml task 3: p.yaml, the container with envFrom added
spec:
  containers:
    - name: config-pod
      image: busybox:stable
      args: ["sleep", "3600"]
      envFrom:
        - configMapRef: {name: app-config}
```
```bash
# Task 4
k create secret generic db-creds --from-literal=user=admin --from-literal=pass=Sup3r
k run db-client --image=busybox:stable $do -- sleep 3600 > d.yaml
# edit d.yaml (below), then:
k apply -f d.yaml
k exec db-client -- cat /etc/db/user       # admin
```
```yaml task 4: the additions in d.yaml
spec:
  containers:
    - name: db-client
      image: busybox:stable
      args: ["sleep", "3600"]
      volumeMounts:
        - {name: creds, mountPath: /etc/db, readOnly: true}
  volumes:
    - name: creds
      secret: {secretName: db-creds}
```
```bash
# Task 5: the generator sets name, image, schedule and command. The three policy fields
# live under spec (at the CronJob level), not inside the job template.
k create cronjob cleanup --image=busybox:stable --schedule="*/15 * * * *" $do -- echo cleaning > c.yaml
# add under spec:  concurrencyPolicy: Forbid
#                  successfulJobsHistoryLimit: 3
#                  failedJobsHistoryLimit: 1
k apply -f c.yaml
k create job cleanup-manual --from=cronjob/cleanup
k logs job/cleanup-manual                  # cleaning
```
Why the wording matters: "never runs two at once" means `concurrencyPolicy: Forbid`; "keeps 3 successful and 1 failed" are the two history limits. If you missed them, note the phrase-to-field mapping in `notes/mistakes.md`.
:::

### Check yourself
:::details Which of today's tasks did you finish over budget, and was the cause typing, docs, or knowledge?
Answer honestly in `notes/mistakes.md`. Typing means practise the commands until they are automatic; docs means you did not know where the example lives, so add the page to your docs map (day 5); knowledge means you need to redo the matching week's lab.
:::

:::details What is the first command you type for every task?
`kubectl config use-context <cluster>` (here `lab-k3s`), followed by switching to or naming the right namespace. Wrong context or namespace means zero marks however good the work is.
:::

:::details Which objects have no `kubectl create` generator?
PersistentVolume, PersistentVolumeClaim, StorageClass, NetworkPolicy, DaemonSet, LimitRange, and an HPA with `behavior`. You copy their examples from the kubernetes.io docs.
:::

Docs: qref kconv rollout

Extra reading (optional): [kubectl Quick Reference](https://kubernetes.io/docs/reference/kubectl/quick-reference/), about 10 minutes, the official completion and alias lines to compare with your own setup.

## Day 2: Scheduling and resource tasks
Goal: Five scheduling and resource tasks inside their budgets.

:::note
**Outside reading needed today: none.** Everything is on this page. If a field name slips, `kubectl explain` (shown below) is built in and works offline.
:::

### Learn (10 min)

#### The refresher: what the scheduler does
When a pod has no node yet, the scheduler works in two steps. First it **filters**: it throws out every node that cannot run the pod (not enough CPU or memory requested, a taint the pod does not tolerate, a `nodeSelector` or required affinity that does not match). Then it **scores** the survivors and picks the best. A pod that no node survives stays `Pending`, and `kubectl describe pod` tells you which filters failed (the `FailedScheduling` event).

#### Reading the task wording
Exam tasks are written in plain English, and each phrase maps to one construct. Read every task twice and underline the phrases:

| The task says | You use | Where |
|---|---|---|
| "only run on nodes labelled X" | `nodeSelector` (simple) or required node affinity | pod spec |
| "prefers" / "should if possible" | `preferred...` affinity, which scores but never blocks | pod spec |
| "must not share a node with" / "at most one per node" | required pod anti-affinity with `topologyKey: kubernetes.io/hostname` | pod spec |
| "keep pods off this node unless..." | a **taint** on the node plus a **toleration** on the pods that may go there | node + pod |
| "runs on every node" | a DaemonSet (usually with tolerations) | workload |
| "default memory limit for a namespace" | a LimitRange | namespace |
| "total cap for a namespace" | a ResourceQuota | namespace |

#### The long YAML path, annotated
Node affinity is the one people forget. This is the full shape:
```yaml node affinity (pod spec excerpt, annotated)
spec:
  affinity:
    nodeAffinity:
      requiredDuringSchedulingIgnoredDuringExecution:   # "must": a filter
        nodeSelectorTerms:
          - matchExpressions:
              - key: env
                operator: In            # also NotIn, Exists, DoesNotExist, Gt, Lt
                values: [prod]
      preferredDuringSchedulingIgnoredDuringExecution:  # "prefer": a score
        - weight: 50                    # 1 to 100
          preference:
            matchExpressions:
              - key: disktype
                operator: In
                values: [ssd]
```
"IgnoredDuringExecution" means: if the node's labels change after the pod is running, the pod is **not** kicked off. If you forget the path, ask the cluster itself:
```bash
kubectl explain pod.spec.affinity.nodeAffinity --recursive | head -n 30
```
A taint is the reverse arrangement: the **node** pushes pods away unless they carry a matching **toleration**. A `NoSchedule` taint blocks new pods only; pods already there stay. `operator: Exists` with no key tolerates everything, which is how system DaemonSets run on every node.

#### Words you just met
| Word | Meaning |
|---|---|
| `topologyKey` | The node label that defines "same place" for anti-affinity; `kubernetes.io/hostname` means "same node" |
| LimitRange | Per-namespace defaults and min/max for containers |
| `defaultRequest` / `default` | LimitRange's default request / default limit |

### Do
1. **Set up and run the tasks.** First, remember the node's name, then do tasks 6 to 10 with `drills/reset.sh t<N>` and a timer each:
   ```bash
   export NODE=$(kubectl get nodes -o jsonpath='{.items[0].metadata.name}'); echo $NODE
   ```
   You should see your node's name (for example `rocky1`). `-o jsonpath` pulls one field out of the output; a trailing `-o wide` on `get pod` shows which node a pod landed on.
   - Task 6 (4 min): Label the node `env=prod`. Create a pod `prod-web` (image `nginx:stable`) that can only run on nodes labelled `env=prod`.
   - Task 7 (6 min): Create a Deployment `spread` with 3 replicas that prefers not to put two of its pods on the same node, but still runs all replicas on a one-node cluster.
   - Task 8 (5 min): Taint the node `app=critical:NoSchedule`. Create a pod `critical` that runs anyway, and show that a normal pod stays Pending. Remove the taint afterwards.
   - Task 9 (5 min): In namespace `t9`, set a LimitRange so containers without limits get a memory limit of `200Mi` and a memory request of `100Mi`, and prove it on a new pod.
   - Task 10 (6 min): Create a DaemonSet `node-agent` in `kube-system` with image `busybox:stable` running `sleep infinity`, requesting 10m CPU, that tolerates every taint.

2. **Verify each result, not just the command.** After each task run the check from the worked answers: `get pod -o wide` (which node?), `describe pod` (events), `get pod -o jsonpath=...` (what was applied?). A pod that is `Running` on the right node is the proof; "apply succeeded" is not.

3. **Clean up.** The tasks touch cluster-wide things, so reset them or later weeks behave oddly:
   ```bash
   kubectl label node $NODE env-
   kubectl taint nodes $NODE app=critical:NoSchedule- 2>/dev/null
   kubectl -n kube-system delete ds node-agent --ignore-not-found
   kubectl get nodes --show-labels | grep -c env=prod
   ```
   The trailing `-` after a label or taint removes it. The last command should print `0`.

4. **Write tasks and solutions into `drills/`** as yesterday, and note any phrase you misread in `notes/mistakes.md`.

5. **Commit.**
   ```bash
   cd ~/k8s-lab && git add drills notes && git commit -m "drill: scheduling tasks 6 to 10"
   ```

:::details Worked answers, tasks 6 to 10 (with the reasoning)
```bash
# Task 6: generate a pod, add nodeSelector, check it landed
k label node $NODE env=prod
k run prod-web --image=nginx:stable $do > p.yaml
# add under spec (same level as containers):   nodeSelector: {env: prod}
k apply -f p.yaml && k get pod prod-web -o wide        # Running on your node
```
```yaml task 6 (pod spec excerpt)
spec:
  nodeSelector:
    env: prod
```
```yaml task 7 (spec.template.spec excerpt of the Deployment)
affinity:
  podAntiAffinity:
    preferredDuringSchedulingIgnoredDuringExecution:   # "prefers": soft rule
      - weight: 100
        podAffinityTerm:
          labelSelector:
            matchLabels: {app: spread}
          topologyKey: kubernetes.io/hostname           # "same node"
```
```bash
# generate the Deployment first:  k create deploy spread --image=nginx:stable --replicas=3 $do > s.yaml
# then add the affinity block above under spec.template.spec
k get pods -l app=spread -o wide     # 3 Running, all on the one node
# Proof that the rule is "soft": change "preferred..." to "required..." and re-apply;
# two pods go Pending with "didn't match pod anti-affinity rules". Change it back.
```
```bash
# Task 8
k taint nodes $NODE app=critical:NoSchedule
k run plain --image=nginx:stable
k describe pod plain | tail -n 4        # FailedScheduling ... untolerated taint {app: critical}
k run critical --image=nginx:stable $do > c.yaml    # add the toleration below, then apply
k get pods -o wide                      # critical Running, plain Pending
k taint nodes $NODE app=critical:NoSchedule-        # trailing dash removes it; plain then starts
```
```yaml task 8 (pod spec excerpt)
spec:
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
      default: {memory: 200Mi}          # the default LIMIT
      defaultRequest: {memory: 100Mi}   # the default REQUEST
```
```bash
# prove it: a pod with no resources gets the defaults injected at creation
k run probe --image=nginx:stable
k get pod probe -o jsonpath='{.spec.containers[0].resources}'; echo
# {"limits":{"memory":"200Mi"},"requests":{"memory":"100Mi"}}
# (the LimitRange only affects pods created AFTER it exists)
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
      tolerations: [{operator: Exists}]     # no key + Exists = tolerate every taint
      containers:
        - name: agent
          image: busybox:stable
          command: ["sleep", "infinity"]
          resources: {requests: {cpu: 10m}}
```
```bash
k -n kube-system get ds node-agent        # DESIRED 1, READY 1 on a one-node cluster
```
Common slip: LimitRange fields are `default` (limit) and `defaultRequest` (request). They sound the wrong way round, so check with the jsonpath line.
:::

### Check yourself
:::details How do you prove a "prefers" rule works on a one-node cluster?
Switch it temporarily to the `required...` form: the pods that would share the node go `Pending`. That shows the rule is being evaluated, and that the soft form lets all three run anyway.
:::

:::details What does `operator: Exists` with no key tolerate?
Every taint, whatever its key, value and effect. It is how system DaemonSets run on tainted nodes.
:::

:::details Where would you check that a LimitRange default was applied?
On the pod itself. The defaults are written into the pod spec when it is created, so this shows them:
```bash
kubectl get pod <name> -o jsonpath='{.spec.containers[0].resources}'
```
`kubectl describe pod <name>` shows the same under the container.
:::

Docs: assign taint lr ds

## Day 3: Networking tasks
Goal: Five networking tasks inside their budgets.

:::note
**Outside reading needed today: none.** Everything is on this page.
:::

### Learn (10 min)

#### The refresher in one picture
Week 5 gave you the chain a request follows. For drilling, you only need the three questions that chain answers:
```text The three questions behind every networking task
 1. Does the Service have endpoints?          kubectl get endpointslices (empty = selector/readiness)
 2. Can a pod reach it by NAME and by IP?     throwaway pod: wget by name, then by IP
 3. Does a policy or the Ingress rule block?  timeout = NetworkPolicy, 404 = no Ingress rule, 503 = no endpoints
```
- **Services**: `kubectl expose deploy NAME --port=P --target-port=T` writes a Service whose selector is copied from the Deployment. `kubectl create service ...` is different: it selects `app=<service name>`, which only matches if the Deployment happens to carry that label. Prefer `expose` for existing Deployments.
- **Ingress**: `kubectl create ingress NAME --class=traefik --rule="host/path*=service:port"`; the `*` means prefix.
- **NetworkPolicy**: no generator. Copy the example from the NetworkPolicy docs page and trim it.

#### The throwaway-pod test
Every task here is verified from a pod, because that is how real traffic arrives. Keep this line in muscle memory:
```bash
k run tmp --rm -it --image=busybox:stable --restart=Never -- wget -qO- -T 2 http://api-svc.t11:8080
```
`-q` quiet, `-O-` print the page to the terminal, `-T 2` give up after 2 seconds. How to read the result:

| You see | It means |
|---|---|
| The web page | It works |
| `wget: bad address 'name'` | DNS cannot resolve the name |
| `wget: can't connect to remote host: Connection refused` (fast) | The IP is right but nothing listens on that port |
| `wget: download timed out` (after 2 seconds) | Packets are being dropped: a NetworkPolicy, or a wrong IP |

For NetworkPolicy tasks, write the test for "allowed" and the test for "blocked" **before** you write the policy. That tells you what "done" looks like, and you see the "blocked" test pass before your policy and fail after.

#### Words you just met
| Word | Meaning |
|---|---|
| Throwaway pod | `kubectl run --rm -it --restart=Never` that deletes itself when you exit |
| Allowed test / blocked test | The two checks that prove a policy does what it should |

### Do
1. **Do tasks 11 to 15** with a reset and timer each, except where noted. The tasks build on each other: tasks 12 and 13 use the Deployment from task 11 (do not reset between them), and task 15 uses the Service from task 11, so keep namespace `t11` until you finish.
   - Task 11 (3 min): In `t11`, expose an existing Deployment `api` (create it: `nginx:stable`, 2 replicas) on a ClusterIP Service `api-svc` port 8080 to container port 80, and prove it answers from another pod.
   - Task 12 (4 min): Expose the same Deployment as a NodePort Service `api-np` on node port 31000.
   - Task 13 (6 min): Create an Ingress `api-ing` for host `api.example.test` that sends `/` to `api-svc` port 8080, using the `traefik` class. Prove it with a `curl` that sends that Host header (see step 2).
   - Task 14 (8 min): In `t14`, pods labelled `role=db` must only accept traffic on TCP 5432 from pods labelled `role=api` in the same namespace. Everything else to `role=db` is blocked.
   - Task 15 (7 min): In namespace `t15`, block all egress from all pods except DNS, and prove a pod can resolve `kubernetes.default` but not fetch `http://api-svc.t11:8080`.

2. **Check the result of each one the way the exam would.** After task 11 you should see the page text `Welcome to nginx!`. After task 12, this returns the same page:
   ```bash
   curl http://127.0.0.1:31000
   ```
   After task 13, this returns it through the Ingress (the Host header picks the rule):
   ```bash
   curl -H 'Host: api.example.test' http://127.0.0.1/
   ```
   For tasks 14 and 15 compare the blocked and allowed outputs with the table above.

3. **Write them into `drills/`**, including the allowed and blocked tests you used, and commit:
   ```bash
   cd ~/k8s-lab && git add drills notes && git commit -m "drill: networking tasks 11 to 15"
   ```

:::details Worked answers, tasks 11 to 15 (with the reasoning)
```bash
# Task 11: expose copies the Deployment's selector for you
k create deploy api --image=nginx:stable --replicas=2
k expose deploy api --name=api-svc --port=8080 --target-port=80
k get endpointslices -l kubernetes.io/service-name=api-svc      # two addresses
k run tmp --rm -it --image=busybox:stable --restart=Never -- wget -qO- -T 2 http://api-svc:8080
# Welcome to nginx! ...

# Task 12: expose again (name the Service differently), add nodePort in the YAML
k expose deploy api --name=api-np --type=NodePort --port=80 $do > np.yaml
#   edit np.yaml: under ports[0] add   nodePort: 31000
k apply -f np.yaml
curl -s http://127.0.0.1:31000 | head -n 4
# (don't use "k create service nodeport api-np": that selects app=api-np, which no pod has)

# Task 13: * after the path means pathType Prefix
k create ingress api-ing --class=traefik --rule="api.example.test/*=api-svc:8080"
curl -s -H 'Host: api.example.test' http://127.0.0.1/ | head -n 4
```
```bash
# Task 14: first set up pods to test with. The db pod listens on 5432 via busybox httpd.
k run db --image=busybox:stable -l role=db -- sh -c 'echo ok > /index.html; httpd -f -p 5432 -h /'
k run api --image=busybox:stable -l role=api -- sleep 3600
k run stranger --image=busybox:stable -- sleep 3600
DB=$(k get pod db -o jsonpath='{.status.podIP}')
# the two tests, BEFORE the policy (both should print "ok"):
k exec api -- wget -qO- -T 2 http://$DB:5432
k exec stranger -- wget -qO- -T 2 http://$DB:5432
# AFTER applying the policy below: api still gets "ok", stranger times out.
```
```yaml task 14
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: db-from-api, namespace: t14}
spec:
  podSelector: {matchLabels: {role: db}}      # protect the db pods
  policyTypes: [Ingress]
  ingress:
    - from:
        - podSelector: {matchLabels: {role: api}}   # same namespace, role=api only
      ports:
        - {protocol: TCP, port: 5432}
```
```yaml task 15
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: egress-dns-only, namespace: t15}
spec:
  podSelector: {}                             # every pod in t15
  policyTypes: [Egress]
  egress:
    - to:
        - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: kube-system}}
          podSelector: {matchLabels: {k8s-app: kube-dns}}   # one peer = AND
      ports:
        - {protocol: UDP, port: 53}
        - {protocol: TCP, port: 53}
```
```bash
# Task 15 proof (with a pod e running in t15: k run e --image=busybox:stable -- sleep 3600)
k exec e -- nslookup kubernetes.default                       # resolves (DNS is allowed)
k exec e -- wget -qO- -T 2 http://api-svc.t11:8080            # name resolves, then: download timed out
```
In task 14 a single policy that selects `role=db` is enough to close everything else, because selecting a pod for ingress means "only what is allowed gets in". In task 15 the name `api-svc.t11` still resolves, so the failure is a timeout rather than `bad address`: that is how you know the block is at the connection, not at DNS.
:::

### Check yourself
:::details In task 14, why is a single policy selecting `role=db` enough to block everything else?
Because once any policy selects a pod for ingress, that pod accepts only traffic some policy allows. The policy allows only `role=api` on 5432, so everything else is dropped. No separate "deny" policy is needed.
:::

:::details In task 15, why must the DNS rule name both UDP and TCP?
DNS normally uses UDP port 53, but falls back to TCP for large answers. Allow only one and some lookups fail intermittently.
:::

:::details Which of these could you verify without a throwaway pod?
Tasks 12 and 13: a NodePort and an Ingress are reached from the host, so `curl` on `127.0.0.1` is enough. Tasks 11, 14 and 15 test traffic between pods, so they need a pod as the client.
:::

Docs: svc ing np dbgsvc

## Day 4: Storage and troubleshooting tasks
Goal: Five storage and troubleshooting tasks inside their budgets, including two you break for yourself first.

:::note
**Outside reading needed today: none.** Everything is on this page. The official Debug Pods page at the bottom is an optional extra.
:::

### Learn (10 min)

#### Troubleshooting is the biggest slice of the exam
Troubleshooting is 30% of the CKA, more than any other area. It looks scary because the faults are unknown, but the method is always the same, and it is the same loop you have been using since week 1:
```text The troubleshooting loop
 1. get       what state is it in?              kubectl get pod -o wide
 2. describe  what does the Events diary say?   kubectl describe pod NAME
 3. logs      what did the app say?             kubectl logs NAME  (add --previous after a crash)
 4. fix the object that is ACTUALLY wrong, then check again
```
Fix the cause, not the symptom: if a Service has no endpoints, the fault is a label or a probe, not the Service.

#### What the status words mean
| Status | Meaning | First look |
|---|---|---|
| `Pending` | No node chosen yet | `describe`: FailedScheduling event (taint, resources, selector), or a claim not bound |
| `ContainerCreating` (long) | Node chosen, volume or image setup stuck | `describe`: mount error, missing ConfigMap or Secret |
| `ImagePullBackOff` / `ErrImagePull` | Cannot download the image | `describe`: wrong name or tag, no network, private registry |
| `CrashLoopBackOff` | Starts, dies, restarts with growing delays | `logs --previous`, then the exit code |
| `OOMKilled` | Killed for exceeding its memory limit | `describe`: Reason OOMKilled, exit 137 |
| `Completed` | A Job's pod finished successfully | Nothing, this is fine |
| `Evicted` | The kubelet pushed it off the node (disk or memory pressure, `emptyDir` over its size limit) | `describe`: the eviction message |

#### Exit codes are clues
The exit code of the container's main process tells you who ended it: `0` finished normally, `1` (or any small number) the application itself failed, `137` killed (128 + signal 9, very often the out-of-memory killer), `143` politely asked to stop (128 + signal 15). You read the last one with:
```bash
kubectl get pod NAME -o jsonpath='{.status.containerStatuses[0].lastState.terminated.exitCode}'
```
(`lastState` holds the previous run; for a pod that never restarts, use `.state.terminated` instead.)

#### The storage refresher
For the two storage tasks, remember Day 2 of week 6: a hand-made PV and claim bind by **class, access mode and size**; a PV needs a folder the container is allowed to write to (SELinux label); a claim can only be expanded if its class allows it and the driver supports it. There is no generator for PV or PVC, so copy the example from the docs.

#### Words you just met
| Word | Meaning |
|---|---|
| Exit code | The number a process returns when it ends; `0` means success |
| OOMKilled | Killed by the kernel for using more memory than its limit |
| `--previous` | Show the logs of the last (crashed) run of a container |

### Do
1. **Do tasks 16 to 20** with a reset and a timer each. For 18 to 20 run the setup line first, **then** start the timer, because the setup is not part of the task.
   - Task 16 (6 min): Create a PV `pv-data` (1Gi, RWO, hostPath `/srv/k8s-pv/data`, class `manual`, `Retain`) and a claim `pvc-data` in `t16` that binds to it. Mount it at `/data` in a pod `data-pod`. (Create and label the folder first: setup A below.)
   - Task 17 (4 min): Create a claim `fast` in `t17` for 500Mi from the `nfs-csi` class, `ReadWriteMany`, and expand it to 1Gi. (As in week 6 day 4, whether the capacity really changes depends on the driver. Do the steps, and report the claim's status honestly.)
   - Task 18 (5 min): Setup: B below. Task: find out why the pod `crash` keeps restarting and what it printed before it died.
   - Task 19 (5 min): Setup: C below. Task: the Service `web` doesn't answer. Fix it.
   - Task 20 (6 min): Setup: D below, then add a 100Mi memory limit to `h.yaml` and apply it. Task: the pod `hungry` won't stay up. Find the reason and make it run without changing what it does.

   The setup commands, to run (and not study) before the timer starts:
   ```bash
   # A (task 16): create the folder and let containers write to it
   sudo mkdir -p /srv/k8s-pv/data && sudo chcon -R -t container_file_t /srv/k8s-pv

   # B (task 18): a pod that fails on purpose
   k run crash --image=busybox:stable -- sh -c 'echo starting; exit 3'

   # C (task 19): a Service with a misspelt selector
   k create deploy web --image=nginx:stable && k expose deploy web --port=80 && k patch svc web -p '{"spec":{"selector":{"app":"wbe"}}}'

   # D (task 20): write the pod YAML for a memory hog
   k run hungry --image=polinux/stress --restart=Never $do -- stress --vm 1 --vm-bytes 250M --vm-hang 1 > h.yaml
   ```

2. **Break it for yourself first, then solve it as a stranger would.** Tasks 18 to 20 are faults someone else set; for two of them, do the setup, then close the setup commands out of your mind and use only the loop above. If you catch yourself guessing the cause because you wrote the setup, stop and run `describe` anyway: in the exam you will not know.

3. **Fix your oldest break/fix scenario** in `drills/breakfix/` without notes. Read only the task part of the file (run its `Setup` lines if it has them), solve it with the loop, and only then look at your solution.

4. **Write tasks and solutions into `drills/`, then clean up and commit.** Remove the cluster-wide leftovers (`pv-data`) and commit:
   ```bash
   kubectl delete pv pv-data --ignore-not-found
   cd ~/k8s-lab && git add drills notes && git commit -m "drill: storage and troubleshooting tasks 16 to 20"
   ```

:::details Worked answers, tasks 16 to 20 (with the reasoning)
```yaml task 16 (no generator: copy from the docs and trim)
apiVersion: v1
kind: PersistentVolume
metadata: {name: pv-data}
spec:
  capacity: {storage: 1Gi}
  accessModes: [ReadWriteOnce]
  persistentVolumeReclaimPolicy: Retain
  storageClassName: manual
  hostPath: {path: /srv/k8s-pv/data}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: pvc-data, namespace: t16}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: manual
  resources: {requests: {storage: 1Gi}}
---
apiVersion: v1
kind: Pod
metadata: {name: data-pod, namespace: t16}
spec:
  containers:
    - name: c
      image: busybox:stable
      command: ["sleep", "3600"]
      volumeMounts: [{name: d, mountPath: /data}]
  volumes:
    - name: d
      persistentVolumeClaim: {claimName: pvc-data}
```
```bash
k get pv,pvc -n t16       # both Bound; the pod Running
# Task 17: create the claim (class nfs-csi, RWX, 500Mi), then grow it
k patch pvc fast -p '{"spec":{"resources":{"requests":{"storage":"1Gi"}}}}'
k get pvc fast            # CAPACITY 1Gi if the driver resized it
k describe pvc fast | tail -n 6   # otherwise read the condition and event, and say so

# Task 18: the loop
k get pod crash                                  # CrashLoopBackOff, RESTARTS climbing
k logs crash --previous                          # "starting" (what it printed before dying)
k get pod crash -o jsonpath='{.status.containerStatuses[0].lastState.terminated.exitCode}'   # 3
# exit code 3 = the application chose to fail; not OOM (137), not a kill (143)

# Task 19: Service exists, no answers -> look at endpoints, then labels
k get endpointslices -l kubernetes.io/service-name=web   # no endpoints
k get pods --show-labels                                # app=web
k get svc web -o jsonpath='{.spec.selector}'; echo      # {"app":"wbe"}: the typo
k patch svc web -p '{"spec":{"selector":{"app":"web"}}}'
k get endpointslices -l kubernetes.io/service-name=web   # now a pod IP is listed
```
```bash
# Task 20: the pod has restartPolicy Never, so the final state is under "State", not "Last State"
k get pod hungry                                 # OOMKilled
k describe pod hungry | grep -A4 'State:'        # Reason: OOMKilled, Exit Code: 137
# 137 = 128 + 9: killed. The limit (100Mi) is below what stress allocates (250M).
# A pod's resources cannot be edited in place: raise the limit in h.yaml and recreate.
k delete pod hungry --force --grace-period=0
#   edit h.yaml: resources: {limits: {memory: 400Mi}}
k apply -f h.yaml
k get pod hungry                                 # Running
```
"Without changing what it does" means do not reduce `--vm-bytes`: the fix is to give the container the memory it really needs.
:::

### Check yourself
:::details What does exit code 137 tell you, and where do you see it?
The process was killed (128 + signal 9), very often by the out-of-memory killer when a container exceeds its memory limit. You see it in `kubectl describe pod` under State or Last State (with Reason `OOMKilled`), or with the jsonpath for `terminated.exitCode`.
:::

:::details Why can't you edit a running pod's memory limit with `kubectl edit`?
Almost all of a pod's spec is immutable once created, including resource limits. Delete and recreate the pod (or change the Deployment's template, which creates new pods). Newer Kubernetes versions can resize some pods in place, but you cannot count on it in an exam.
:::

:::details A Service has no endpoints. Name your first two commands.
Confirm it, then compare the pods' labels with the Service's selector to see why it matches nothing:
```bash
kubectl get endpointslices -l kubernetes.io/service-name=<name>
kubectl get pods --show-labels
kubectl get svc <name> -o jsonpath='{.spec.selector}'
```
If the labels match, the pods are probably not Ready: `kubectl describe pod` shows why.
:::

Docs: dbgpod dbgsvc pv

Extra reading (optional): [Debug Pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/), about 15 minutes. Go to "My pod stays pending" and "My pod is crashing or otherwise unhealthy" for the official causes and fixes.

## Day 5: Redo the slow ones and drill the docs
Goal: Bring every task inside its budget, and find any docs page in under 30 seconds.

:::note
**Outside reading needed today: yes, but only the pages you are practising on.** Today is the kubernetes.io documentation itself: you open the site and search it, because the exam lets you use it. There is nothing to read first; the table in the worked answers tells you the page names to aim for.
:::

### Learn (10 min)

#### Speed is not typing faster
When a task goes over budget, the cause is rarely slow typing. It is a **pause**: a moment where you stopped and did not know the next move. Pauses come in four kinds, and each has a different cure:

| Kind of pause | What it feels like | Cure |
|---|---|---|
| Knowledge | "I do not know how this object works" | Go back to that week's lab and redo it, not the drill |
| Recall | "I know it exists but not the field name or where it goes in the YAML" | `kubectl explain`, or the docs page; add it to your docs map |
| Mechanics | Indentation errors, a typo, the wrong namespace | Use generators and `kubectl apply --dry-run=server -f file.yaml` to catch YAML errors before you apply |
| Verification | "Did that work?" and a long wait | Write the one check command into the task file in advance |

So the method for each slow task: rerun it, and each time you stop, write down the kind of pause and the exact step in `notes/mistakes.md`. Fix that one thing, not "everything".

#### How to search the Kubernetes docs fast
The exam lets you use the kubernetes.io docs (and not other sites). Three habits:
- Search with the **object name or a short phrase**: "networkpolicy", "persistent volume", "taint", "configure liveness", "assign pods nodes". Long questions search badly.
- Look for a page with a copyable YAML example near the top. Concept pages usually have one. Task pages ("Configure a Pod to ...") are step by step and also have one.
- `kubectl explain <path>` is part of the cluster, so it works with no browser. Use it for field names. Use the docs for whole example objects.

#### Words you just met
| Word | Meaning |
|---|---|
| Pause | A moment of hesitation inside a task; the thing you are really trying to remove |
| Docs map | Your own list of "term, page title, section" so you do not search from scratch |

### Do
1. **Redo every task you missed or went over budget on, in random order.** `shuf` shuffles the list so you do not get used to the order. Read only the task file, never the solution file, until you have verified your result:
   ```bash
   ls drills/cka-core | shuf
   cat drills/cka-core/<one of them>.md
   ```
   Run `drills/reset.sh tN`, start `tm`, and work. After each, write in `notes/mistakes.md` which kind of pause cost you the most time and the exact step.

2. **Docs race.** For each term below, open kubernetes.io/docs, search it, and get to a copyable YAML example. Target: 30 seconds each. Use a phone timer or `tm`. Terms: NetworkPolicy, PersistentVolume with hostPath, pod with node affinity, toleration, liveness probe, HPA `autoscaling/v2`, CronJob, Ingress with TLS, ConfigMap as a volume, StatefulSet. Anything over 30 seconds goes on a "redo" list.

3. **Write your docs map** in `notes/docs-map.md`: a table with three columns, the term, the page title, and the section where the example sits. Write it from what you really found, then compare it with the worked answer below. (A map in your own words is the one you will remember.)

4. **Add three more tasks of your own** (21 to 23) for the areas you were slowest in. A good task has: the context and namespace line, a precise task text, a time budget (look at similar tasks for the right size), a check command, and a solution file. Examples to adapt: "add a readiness probe to an existing Deployment", "create a ResourceQuota that limits a namespace to 5 pods", "make a Service reachable from a different namespace by name".

5. **Commit.**
   ```bash
   cd ~/k8s-lab && git add drills notes && git commit -m "drill: retakes, docs map and tasks 21 to 23"
   ```

:::details Worked answer: a docs map to compare with yours
Page titles shift a little over time, so treat this as a map, not scripture. Search the quoted words.

| Term | Search for | Where the example is |
|---|---|---|
| NetworkPolicy | "network policies" | The concept page, section "The NetworkPolicy resource" (a full example) and the default-deny examples further down |
| PersistentVolume with hostPath | "configure pod persistent volume" | The task page "Configure a Pod to Use a PersistentVolume for Storage": `pv-volume.yaml` |
| Pod with node affinity | "assign pods to nodes" | The concept page "Assigning Pods to Nodes", section "Node affinity" |
| Toleration | "taints and tolerations" | The concept page, the first YAML example for a pod with a `tolerations` block |
| Liveness probe | "configure liveness probes" | The task page "Configure Liveness, Readiness and Startup Probes" |
| HPA `autoscaling/v2` | "horizontal pod autoscaling" | The concept page, the "Horizontal Pod Autoscaling" walkthrough and its YAML with `metrics` and optional `behavior` |
| CronJob | "cronjob" | The concept page "CronJob" (a full example) |
| Ingress with TLS | "ingress" | The concept page, the TLS section |
| ConfigMap as a volume | "configure pod configmap" | The task page "Configure a Pod to Use a ConfigMap", the section on populating a volume |
| StatefulSet | "statefulset" | The concept page "StatefulSets", the example with `volumeClaimTemplates` |

If your map has pages that work just as well, keep them: the point is that you can reach an example fast.
:::

### Check yourself
:::details Which three tasks are still over budget, and what exactly slows you down on each?
Name the task, then name the kind of pause (knowledge, recall, mechanics, verification) and the step. If you can only say "everything", rerun the task once more and write down every moment you stop.
:::

:::details Can you name the docs page for a NetworkPolicy example without searching?
The concept page "Network Policies", with its "NetworkPolicy resource" example. If you hesitated, add it to `notes/docs-map.md` and race it again tomorrow.
:::

Docs: kdocs qref cur

## Day 6 (weekend): The phase 2 gate
Goal: Pass a mixed set of timed tasks from all five areas using only `kubectl` and the official docs, then merge the week and tag `phase-02-complete`. Allow about 3 hours.

:::note
**Outside reading needed today: none to start.** You use the kubernetes.io docs during the run, exactly as in the exam, but nothing has to be read beforehand. The worked answers are at the end of the page: do not open them until you have finished the run.
:::

### Learn (10 min)

#### What the gate is
The gate is a dress rehearsal. You complete a mixed set of tasks from all five areas (workloads, scheduling, networking, storage, troubleshooting) using only `kubectl` and the official docs, and finish each one inside the time you gave it. It passes when **every area is green**. It is not a test of whether you can eventually do things; it is a test of whether you can do them at exam speed, unaided. If it fails, that is useful: it points exactly at what to practise in phase 3.

Choose tasks you have **not** done in exactly this form. Reword them, change the names and numbers, or ask someone to pick them for you. If you simply replay this week's tasks you are testing your memory of the answers.

#### Exam technique that the gate practises
- **Read the task twice**, underline the hidden requirement ("only", "must not", "at most", "default").
- **Context and namespace first**, every task.
- **Easy tasks first.** If you are stuck, write the task number down and move on; come back at the end. In the real exam, tasks are not equal, and time spent on one stuck task is lost from three easy ones.
- **Verify the outcome**, not the command. A task that works but was never checked is a gamble.
- **Leave nothing half-done.** A task that is 80% right usually scores 0 for that part, so decide early whether to finish or skip.

#### What each area tests (a one-line refresher)
| Area | The key idea to have ready | Taught in |
|---|---|---|
| Workloads | Deployments roll out by swapping ReplicaSets; config comes in as env vars or files; Jobs finish, CronJobs repeat | Week 3 |
| Scheduling | Filter then score; selectors and affinity attract, taints repel; DaemonSets run everywhere | Week 4 |
| Networking | Service selects by label; Ingress and Gateway route HTTP; NetworkPolicy only allows | Week 5 |
| Storage | Claim binds to a PV by class, mode and size; classes provision on demand; StatefulSets give each replica its own claim | Week 6 |
| Troubleshooting | `get`, `describe`, `logs --previous`; fix the object that is actually wrong | Every week |

#### Words you just met
| Word | Meaning |
|---|---|
| Gate | A final timed run that must pass before you move on |
| Pass | Result verified and finished inside the budget |
| Green | An area where every task passed |

### Do
1. **Start from a clean cluster so nothing helps you.** Delete all `t*` namespaces from the week (`t1`, `t3`, ...) and any leftovers:
   ```bash
   kubectl get ns -o name | grep '/t[0-9]' | xargs -r kubectl delete
   kubectl get pv
   kubectl get ns
   ```
   `xargs -r` skips the delete if nothing matched. Delete any stray PVs, then check that no node taints or labels from the week remain:
   ```bash
   kubectl delete pv <name>
   kubectl describe node | grep -E 'Taints|env='
   ```

2. **Choose 12 tasks:** 3 workloads, 3 scheduling, 3 networking, 2 storage, 1 troubleshooting. Shuffle them, reword them, and write the list with a budget for each into `drills/gates/phase-02.md`. The budgets should add up to about 70 minutes. If you have nobody to choose for you, use the sample set at the end of this page (no answers visible until you have finished: it is in a collapsed block, but its task list is not the answer). Write each task's check command in the file next to it.

3. **Run them in one sitting with a timer, only `kubectl` and kubernetes.io.** Use the CKA practice timer on the phase 4 page if you like: press Next task as you finish each. Start every task with the context line and `drills/reset.sh <namespace>` (for the sample set, the namespace the task names). Do not look at your notes. Use `kubectl explain` freely, because it is built into the cluster.

4. **Mark each task pass or fail.** A task passes if the result verifies **and** it finished inside its budget. Be strict: "nearly" is a fail.

5. **If any task fails, fix the gap**, pick a **new** task from the same area (not the same one again), and re-run just those. The gate passes when every area is green. Write the failures in `notes/mistakes.md` as the list for phase 3: the task, the kind of pause (knowledge, recall, mechanics, verification) and the fix.

6. **Write `notes/week-07.md` with your times, then commit, push, merge and tag.** Do this on `phase-02/week-07-drills`:
   ```bash
   cd ~/k8s-lab
   git add . && git commit -m "drill: phase 2 gate run" && git push -u origin phase-02/week-07-drills
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   git tag -a phase-02-complete -m "Phase 2 gate: timed tasks, no notes"
   git push origin phase-02-complete
   ```
   The tag is made **after** you are back on `main` with the merge pulled, so it points at the merge commit. If `gh` is not set up, make the pull request and merge it in the GitHub website, then run the last four lines. Check the tag:
   ```bash
   git tag -n | grep phase-02
   git log --oneline -1
   ```

7. **Look ahead.** Next week moves to `lab-kubeadm`: real virtual machines on this host. Check the host has room. For week 8 you need `cp1` (4 GB RAM) and `worker1` and `worker2` (16 GB each on a 64 GB host, or 8 GB each on a 32 GB host); see the sizing table on the [baseline](#baseline) page. Confirm virtualisation works:
   ```bash
   sudo virt-host-validate qemu
   free -g
   nproc
   ```
   You should see mostly `PASS` lines from `virt-host-validate` (a `WARN` about IOMMU is harmless here) and enough free memory and CPU threads for the VMs.

:::details Sample gate set (use it only if nobody chooses for you)
Context for all of them: `kubectl config use-context lab-k3s`. Use a fresh namespace per task, named after it (`w1`, `w2`, `s1`, ...), unless the task says otherwise.

Workloads
- W1 (6 min): Create Deployment `shop-web` (`nginx:1.27`, 2 replicas) in `w1` with a CPU request of 50m and a memory limit of 128Mi, then scale it to 4 replicas.
- W2 (6 min): Create a Job `batch-once` (`busybox:stable`, running `echo done`) that completes 3 times, at most 2 at a time.
- W3 (6 min): Create a pod `init-demo` with an init container that writes `ready` to `/work/msg` on a shared `emptyDir`, and a main container (`busybox:stable`, `sleep 3600`) that can read `/work/msg`.

Scheduling
- S1 (5 min): Taint the node `dedicated=gpu:NoSchedule`. Create a Deployment `gpu` (2 replicas, `nginx:stable`) that tolerates it. Then remove the taint.
- S2 (6 min): Label the node `disk=ssd`. Create a pod `ssd-pod` that must run on nodes with that label, using required node affinity (not `nodeSelector`).
- S3 (6 min): In `w1` (no reset: it uses W1's Deployment), create an HPA for `shop-web` with min 2, max 5 and a 60% CPU target.

Networking
- N1 (6 min): Expose a Deployment `gate` (`nginx:stable`) as a Service, and create an Ingress for host `gate.lab.test`, path `/shop`, class `traefik`, to it.
- N2 (8 min): In `n2`, pods `app=backend` accept TCP 8080 only from pods `app=frontend` in namespaces labelled `tier=web`. (Create a namespace and label it for the test.)
- N3 (6 min): Setup: N3 setup below. The Service does not answer. Fix it.

Storage
- ST1 (6 min): Create a 200Mi claim `notes` from the default class, mount it in a pod, write a file, delete the pod, and read the file from a new pod.
- ST2 (6 min): Create a StatefulSet `kv` with 2 replicas (`nginx:stable`) with a 100Mi `volumeClaimTemplates` entry, and its headless Service.

Troubleshooting
- T1 (6 min): Setup: T1 setup below. Find out why no pod is running and fix it.

Budgets add up to 73 minutes. Run the two setup commands before starting the timer on N3 and T1:
```bash
# N3 setup
k create deploy site --image=nginx:stable && k expose deploy site --port=80 && k patch svc site -p '{"spec":{"selector":{"app":"sitee"}}}'

# T1 setup
k create deploy broken --image=nginx:stable-typo
```
:::

:::details Worked answers for the sample set (open only after the run)
```bash
export NODE=$(kubectl get nodes -o jsonpath='{.items[0].metadata.name}')   # needed for S1 and S2
# W1
k create deploy shop-web --image=nginx:1.27 --replicas=2
k set resources deploy shop-web --requests=cpu=50m --limits=memory=128Mi
k scale deploy shop-web --replicas=4
k get deploy shop-web -o jsonpath='{.spec.template.spec.containers[0].resources}'; echo

# W2: generate, then add two fields under spec
k create job batch-once --image=busybox:stable $do -- echo done > j.yaml
#   under spec add:  completions: 3   and   parallelism: 2
k apply -f j.yaml && k get job batch-once        # COMPLETIONS 3/3 after a while
```
```yaml W3
apiVersion: v1
kind: Pod
metadata: {name: init-demo}
spec:
  initContainers:
    - name: seed
      image: busybox:stable
      command: ["sh", "-c", "echo ready > /work/msg"]
      volumeMounts: [{name: work, mountPath: /work}]
  containers:
    - name: main
      image: busybox:stable
      command: ["sleep", "3600"]
      volumeMounts: [{name: work, mountPath: /work}]
  volumes:
    - name: work
      emptyDir: {}
```
```bash
k exec init-demo -- cat /work/msg     # ready

# S1
k taint nodes $NODE dedicated=gpu:NoSchedule
k create deploy gpu --image=nginx:stable --replicas=2 $do > g.yaml
#   add under spec.template.spec:
#     tolerations: [{key: dedicated, operator: Equal, value: gpu, effect: NoSchedule}]
k apply -f g.yaml && k get pods -o wide
k taint nodes $NODE dedicated=gpu:NoSchedule-
```
```yaml S2 (after: k label node $NODE disk=ssd)
apiVersion: v1
kind: Pod
metadata: {name: ssd-pod}
spec:
  affinity:
    nodeAffinity:
      requiredDuringSchedulingIgnoredDuringExecution:
        nodeSelectorTerms:
          - matchExpressions:
              - {key: disk, operator: In, values: [ssd]}
  containers:
    - {name: c, image: nginx:stable}
```
```bash
# S3: needs the CPU request from W1, or the target shows <unknown>
k autoscale deploy shop-web --min=2 --max=5 --cpu-percent=60
k get hpa shop-web        # TARGETS like cpu: 0%/60%

# N1
k create deploy gate --image=nginx:stable
k expose deploy gate --port=80
k create ingress gate --class=traefik --rule="gate.lab.test/shop*=gate:80"
curl -si -H 'Host: gate.lab.test' http://127.0.0.1/shop/ | head -n 1
# nginx has no /shop page, so you get nginx's own HTML 404. That proves the route reached nginx:
# Traefik's own 404 would be the plain text "404 page not found".
```
```yaml N2 (after: k create ns n2web && k label ns n2web tier=web)
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: backend-from-frontend, namespace: n2}
spec:
  podSelector: {matchLabels: {app: backend}}
  policyTypes: [Ingress]
  ingress:
    - from:
        - namespaceSelector: {matchLabels: {tier: web}}
          podSelector: {matchLabels: {app: frontend}}     # same list item = AND
      ports:
        - {protocol: TCP, port: 8080}
```
```bash
# N3
k get endpointslices -l kubernetes.io/service-name=site     # no endpoints
k patch svc site -p '{"spec":{"selector":{"app":"site"}}}'

# ST1: the default class (local-path) waits for a pod, so the claim is Pending until you create the pod
```
```yaml ST1 and ST2
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: notes}
spec:
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 200Mi}}
---
apiVersion: v1
kind: Service
metadata: {name: kv}
spec:
  clusterIP: None
  selector: {app: kv}
  ports: [{port: 80}]
---
apiVersion: apps/v1
kind: StatefulSet
metadata: {name: kv}
spec:
  serviceName: kv
  replicas: 2
  selector: {matchLabels: {app: kv}}
  template:
    metadata: {labels: {app: kv}}
    spec:
      containers:
        - name: c
          image: nginx:stable
          volumeMounts: [{name: data, mountPath: /usr/share/nginx/html}]
  volumeClaimTemplates:
    - metadata: {name: data}
      spec:
        accessModes: [ReadWriteOnce]
        resources: {requests: {storage: 100Mi}}
```
```bash
# ST1 verify: pod writes, delete it, a second pod mounting claim "notes" reads the file
# T1: the loop
k get pods                                  # ErrImagePull / ImagePullBackOff
k describe pod -l app=broken | tail -n 6    # "manifest for nginx:stable-typo not found"
k set image deploy/broken nginx=nginx:stable
k rollout status deploy/broken
```
After marking, compare your slow steps with the kind of pause table from day 5.
:::

### Check yourself
:::details Which area had the most failed or slow tasks, and what is your plan for it in week 13?
Name the area and the kind of pause (knowledge, recall, mechanics, verification). The plan should be specific: for example "redo week 5 day 5 NetworkPolicy lab, then three timed NetworkPolicy tasks a day for a week", not "practise more".
:::

:::details Did you verify every result, or did you trust a command's output?
A command succeeding only means the API accepted it. Verifying means a pod is `Running` on the right node, a curl gets the answer, a claim is `Bound`, a policy blocks the test pod. Any task you did not verify should count as a fail.
:::

:::details Is `phase-02-complete` on the merge commit in `main`?
Check with:
```bash
git log --oneline -3
git show phase-02-complete --stat | head
```
The tag should point at the commit that merged the week 7 branch into `main`. If it points at a branch commit, delete it, switch to `main`, pull, and tag again:
```bash
git tag -d phase-02-complete
git push origin :refs/tags/phase-02-complete
```
:::

Docs: cka cur tips
