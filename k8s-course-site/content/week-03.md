---
week: 3
phase: 2
title: Workloads in depth
short: Workloads
cluster: lab-k3s
branch: phase-02/week-03-workloads
summary: Deployments, rolling updates and rollbacks, ConfigMaps and Secrets, resource requests and limits, the Horizontal Pod Autoscaler, Jobs and CronJobs, Helm and Kustomize.
lede: Week 1 showed you each workload object once. This week you learn the fields the CKA asks about, practise them until you can write them from memory, and start a drills folder you'll keep adding to until the exam.
links: deploy cm sec res hpa job cron
---
The Workloads and Scheduling domain is 15% of the CKA, but almost every other task uses a Deployment, a ConfigMap or a resource limit somewhere. (The CKA is the Certified Kubernetes Administrator exam, a timed, hands-on test in a terminal with only the kubernetes.io docs open. You do not have to sit it to benefit from the course, but the labs are shaped like it.)

Week 1 showed you each workload object once. This week goes deeper into the knobs on each, one day at a time: how updates roll, how config reaches a pod, how much CPU and memory a pod may use, how to scale automatically, and how to run work that finishes. Each day has the same shape as before: **Learn** (plain-English teaching, read it first), **Do** (steps with what you should see) and **Check yourself** (answers hidden until you click). A bold box at the top of every day says whether you need to read anything on another website; links at the bottom are optional extras. Work on lab-k3s and try the labs before you open the reference solutions.

### Every week in phase 2
- Do the labs on lab-k3s and commit the manifests under `phase-02-cka-core/week-03/`.
- Practise with only the kubernetes.io docs open.
- Add one break/fix scenario to `drills/` and fix it a week later without notes.

## Day 1: Rolling updates, rollbacks and strategies
Goal: Control exactly how a Deployment replaces its pods, and recover from a bad rollout in under a minute.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The links at the bottom are extra.
:::

### Learn (20 min)

#### The problem: updating without a gap, and getting out of trouble
In week 1 you changed an image and watched the Deployment swap pods. Today you control *how fast* and *how carefully* it swaps, and you learn the exact commands to get out when an update goes wrong. In real life, and in the exam, you will meet "the new version is broken, undo it" more often than any other Kubernetes task.

#### The airport-gate analogy
Imagine 4 planes (pods) are on stand serving passengers (traffic), and you want to replace them with newer planes.
- **Safe and slow:** bring in one new plane first (an *extra* one, `maxSurge: 1`), wait until it is ready for passengers, and only then retire one old plane. You never serve fewer than 4 planes. (`maxUnavailable: 0`.)
- **Fast and risky:** retire several old planes at once to make room, so the swap is quicker but capacity dips.
- **Everything off, then everything on** (`Recreate`): send all old planes away, then bring in all the new ones. There is a gap with no planes at all.

Where the analogy breaks: real extra pods need spare CPU and memory on the node, so a big surge can make some pods wait as Pending.

#### The two dials
```yaml
strategy:
  type: RollingUpdate
  rollingUpdate:
    maxSurge: 1          # how many EXTRA pods (above replicas) may exist during the update
    maxUnavailable: 0    # how many pods may be missing (not ready) during the update
```
Both accept a number or a percentage. Percentages are rounded: surge **up**, unavailable **down**. With 4 replicas, `maxSurge: 1` and `maxUnavailable: 0`, you will always see between 4 and 5 pods, and at least 4 of them ready. With 10 replicas and 25% for both: surge is 3 (2.5 rounded up), unavailable is 2 (2.5 rounded down), so you can see up to 13 pods and as few as 8 ready.

Three more fields matter:
- `minReadySeconds`: a new pod must stay Ready for this many seconds before it counts as available. It catches pods that start fine and crash a moment later.
- `progressDeadlineSeconds` (default 600): if the rollout makes no progress for this long, Kubernetes marks it as failed. It does **not** undo it. Marking is only a label that `kubectl rollout status` reads.
- `strategy.type: Recreate`: kills every old pod, then starts the new ones. Use it when two versions must never run together, for example when both would write the same single-writer volume.

#### What creates a new ReplicaSet
Remember the chain: Deployment owns ReplicaSets, which own pods. Anything inside `spec.template` (image, env vars, labels, resources) is the *pod blueprint*. Change the blueprint and you get a new ReplicaSet and a rollout. Changing `replicas` is just the number on the order sheet; it scales the current ReplicaSet and creates no new revision.

#### Revisions and history
Each blueprint version is a **revision** kept as an old ReplicaSet scaled to 0. `kubectl rollout history` lists them, `kubectl rollout undo` goes back one, and `--to-revision=N` goes back to a specific one. The `CHANGE-CAUSE` column is blank unless you write a note into the annotation `kubernetes.io/change-cause`.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Strategy | The rule a Deployment follows to replace pods |
| `maxSurge` | Extra pods allowed on top of `replicas` during an update |
| `maxUnavailable` | Pods allowed to be missing during an update |
| `minReadySeconds` | How long a new pod must stay Ready before it counts |
| Revision | A saved version of the pod blueprint |
| Rollout | One update from an old blueprint to a new one |
| Rollback | Going back to an older revision |

### Do
1. **Start the week's branch and a working folder, plus a namespace.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-02/week-03-workloads
   mkdir -p phase-02-cka-core/week-03 && cd phase-02-cka-core/week-03
   kubectl create namespace wl
   kubectl config set-context --current --namespace=wl
   ```
   A **namespace** is a folder inside the cluster that groups objects, so this week's experiments stay apart from week 1's. The last command makes `wl` your default, so you do not need `-n wl` each time. You should see `namespace/wl created` and `Context "lab-k3s" modified.` (the context you named in week 1).

2. **Write `rollout.yaml`**: a Deployment `shop` with 4 replicas of `nginx:1.27`, strategy `RollingUpdate` with `maxSurge: 1` and `maxUnavailable: 0`, `progressDeadlineSeconds: 60`, `minReadySeconds: 5`, and a readiness probe on `/`. Type it yourself (the reference solution is below). Apply and check:
   ```bash
   kubectl apply -f rollout.yaml
   kubectl rollout status deploy/shop
   kubectl get pods
   ```
   You should see `deployment "shop" successfully rolled out` and four pods `1/1 Running`.

3. **Roll out a new version, record why, and watch the ReplicaSets trade pods.** Use two terminals if you like; otherwise just run the commands in order.
   ```bash
   kubectl set image deploy/shop nginx=nginx:1.28
   kubectl annotate deploy/shop kubernetes.io/change-cause="upgrade to 1.28" --overwrite
   kubectl get rs -w        # press Ctrl+C when the old ReplicaSet reaches 0
   kubectl rollout history deploy/shop
   ```
   In `get rs -w` you should see lines like this change over about 20 seconds:
   ```text Roughly
   NAME              DESIRED   CURRENT   READY   AGE
   shop-6d8c9f7b5    4         4         4       2m
   shop-7f4b8d6c9    1         1         0       1s     <- new one starts with one pod
   shop-7f4b8d6c9    1         1         1       7s
   shop-6d8c9f7b5    3         3         3       7s     <- old one drops by one
   ```
   The new ReplicaSet grows one pod at a time while the old one shrinks. The history shows revisions 1 and 2, with `upgrade to 1.28` next to revision 2.

4. **Break it on purpose: a bad image.**
   ```bash
   kubectl set image deploy/shop nginx=nginx:1.99-nope
   kubectl rollout status deploy/shop
   ```
   After a few lines like `Waiting for deployment "shop" rollout to finish: 1 out of 4 new replicas have been updated...`, you should see, after about 60 seconds: `error: deployment "shop" exceeded its progress deadline`. That is `progressDeadlineSeconds: 60` doing its job. Now look at the pods. You should see four old pods `Running` and one new pod in `ImagePullBackOff`. Customers are still being served by the old four, because `maxUnavailable: 0` forbids removing an old pod before a new one is ready. Read the reason by describing the broken pod (use its real name) and look at Events for `Failed to pull image`:
   ```bash
   kubectl get pods
   kubectl describe pod <the broken pod>
   ```

5. **Recover, then go back to a specific revision.**
   ```bash
   kubectl rollout undo deploy/shop
   kubectl rollout history deploy/shop
   kubectl rollout undo deploy/shop --to-revision=1
   kubectl get deploy shop -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'
   ```
   The first `undo` goes back one step (to 1.28), and the broken pod disappears. `history` shows revisions renumbered (an undone revision gets a new number at the top). The last command should print `nginx:1.27`, because `--to-revision=1` re-applied the very first blueprint. Time this recovery: it should take well under a minute.

6. **Batch several changes into one rollout with pause and resume.** Without pausing, every change starts its own rollout.
   ```bash
   kubectl rollout pause deploy/shop
   kubectl set image deploy/shop nginx=nginx:1.28
   kubectl set env deploy/shop MODE=batch
   kubectl rollout resume deploy/shop
   kubectl rollout history deploy/shop    # one new revision, not two
   ```
   While paused, nothing happens to the pods; `resume` then applies both changes together as a single rollout.

7. **Switch the strategy to `Recreate`.** Open the live Deployment in your editor:
   ```bash
   kubectl edit deploy/shop
   ```
   Change `type: RollingUpdate` to `type: Recreate` and **delete the whole `rollingUpdate:` block**, then save. Break it first if you like: leave the block in and read the rejection, ``spec.strategy.rollingUpdate: Forbidden: may not be specified when strategy `type` is 'Recreate'``. Once it is accepted, start a watch in a second terminal, then change the image again in the first:
   ```bash
   kubectl get pods -w                              # second terminal
   kubectl set image deploy/shop nginx=nginx:1.27   # first terminal
   ```
   You should see all four old pods go `Terminating` first, then four new pods start, with a short gap when no pod is Ready.

8. **Commit.** `rollout.yaml` still describes the first version you wrote, which is what you want in git. Commit it:
   ```bash
   git add . && git commit -m "feat: rollout strategies lab"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml rollout.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: shop
spec:
  replicas: 4
  progressDeadlineSeconds: 60
  minReadySeconds: 5
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 1
      maxUnavailable: 0
  selector:
    matchLabels:
      app: shop
  template:
    metadata:
      labels:
        app: shop
    spec:
      containers:
        - name: nginx
          image: nginx:1.27
          ports:
            - containerPort: 80
          readinessProbe:
            httpGet:
              path: /
              port: 80
            periodSeconds: 3
```
:::

### Check yourself
:::details Which of these create a new ReplicaSet: scaling to 6 replicas, adding an env var, changing a label in the pod template?
Adding an env var and changing a pod-template label do, because both change the pod blueprint. Scaling does not; it only changes the count on the current ReplicaSet.
:::

:::details With 10 replicas, `maxSurge: 25%` and `maxUnavailable: 25%`, what is the most and fewest pods you can see during a rollout?
Surge rounds up (2.5 to 3), so at most 13 pods exist. Unavailable rounds down (2.5 to 2), so at least 8 are ready.
:::

:::details Does a failed rollout roll itself back?
No. After `progressDeadlineSeconds` it is marked as failed, but the Deployment just stays stuck. You run `kubectl rollout undo` yourself.
:::

### Extra reading (optional, not needed to finish today)
- The official [Performing a Rolling Update](https://kubernetes.io/docs/tutorials/kubernetes-basics/update/update-intro/) tutorial runs in a browser sandbox. Look at "Roll back an update". About 10 minutes.

Docs: deploy rs rollout

## Day 2: ConfigMaps and Secrets every way
Goal: Inject configuration as environment variables and as files, know which ones update live, and see how thin Secret protection is.

:::note
**Outside reading needed today: none.** Everything is on this page. The links at the bottom are extra.
:::

### Learn (20 min)

#### The problem: settings do not belong inside the image
If the log level, a hostname or a password is baked into a container image, changing it means building a new image. You want to keep **settings outside** and hand them to the pod when it starts. You met ConfigMaps and Secrets in week 1. Today is about the *different ways* to hand them over, because each way behaves differently when you change the value later, and that difference is a favourite exam question.

#### The recipe-card analogy
A ConfigMap is a recipe card kept in a drawer. The cook (container) can get the card's contents in two ways:
1. **Read it once, at the start of the shift, and memorise it** (environment variables). If someone edits the card later, the cook still remembers the old version until sent home and re-hired (the pod restarts).
2. **Keep the card pinned on the wall** (mounted as a file). If someone edits the card, the wall copy is replaced within a minute or so, and the cook sees the new text next time they look, *if the app re-reads the file*.

The analogy breaks in one place: a **`subPath`** mount is like photocopying one line of the card and gluing it onto the wall. That one pasted line never refreshes.

```text Three ways to consume the same ConfigMap
ConfigMap app-cfg { MODE: lab, LOG_LEVEL: debug }
   |-- env var MODE              -> fixed at container start; edits ignored until restart
   |-- volume at /etc/app/       -> files appear; edits arrive within ~1 minute
   |-- volume + subPath          -> one file; edits NEVER arrive
```

#### Reading a pod that uses both
```yaml config-pod.yaml, annotated
apiVersion: v1
kind: Pod
metadata:
  name: cfg
spec:
  containers:
    - name: app
      image: busybox:stable
      command: ["sleep", "3600"]       # keep the container alive so we can poke at it
      env:
        - name: MODE                   # the variable's name inside the container
          valueFrom:
            configMapKeyRef:           # take ONE key from a ConfigMap
              name: app-cfg
              key: MODE
      envFrom:
        - secretRef:                   # take EVERY key of a Secret as variables
            name: app-sec
      volumeMounts:                    # where each volume appears inside the container
        - name: conf                   # must match a volume name below
          mountPath: /etc/app          # a folder: each key becomes a file in it
  volumes:                             # the pod-level list of things that can be mounted
    - name: conf
      configMap:
        name: app-file
```
Note the two-step pattern for files: declare the source under `volumes:` (what), then reference it by name under `volumeMounts:` (where).

#### Secrets: only a little better than ConfigMaps
A Secret works like a ConfigMap, but its values are stored **base64-encoded**. Base64 is a way of writing bytes as letters. It is not encryption: anyone who can read the Secret can decode it in one command. What really protects Secrets is controlling who may read them (RBAC, a later week) and encrypting them at rest. Kinds of Secret you will meet: `Opaque` (any data), `kubernetes.io/tls` (a certificate and key) and `kubernetes.io/dockerconfigjson` (registry login).

`immutable: true` on a ConfigMap or Secret forbids changes. To change one you create a new one with a new name. This prevents accidents and reduces load on the API server.

#### Words you just met

| Word | Plain meaning |
|---|---|
| `env` / `valueFrom` | Set one environment variable from a key elsewhere |
| `envFrom` | Import every key of a ConfigMap or Secret as variables |
| Volume | Something a pod can mount as a folder |
| `volumeMounts` | Where a volume appears inside a container |
| `subPath` | Mount only one entry of a volume (does not auto-update) |
| base64 | A way to write bytes as text; not secret |
| Immutable | Cannot be changed after creation |

### Do
1. **Create config three ways and compare the objects.**
   ```bash
   cd ~/k8s-lab/phase-02-cka-core/week-03
   kubectl create configmap app-cfg --from-literal=MODE=lab --from-literal=LOG_LEVEL=debug
   printf 'listen 8080;\nworkers 2;\n' > app.conf
   kubectl create configmap app-file --from-file=app.conf
   kubectl create secret generic app-sec --from-literal=DB_PASSWORD=s3cret --from-literal=API_TOKEN=abc123
   kubectl get cm app-cfg app-file -o yaml
   ```
   `--from-literal` makes a key from text you type; `--from-file` makes the key name from the file name and the value from its contents. In the YAML you should see `data:` with `LOG_LEVEL: debug` and `MODE: lab` in the first, and a key `app.conf` holding two lines in the second.

2. **Write `config-pod.yaml`** from the annotated version above: a pod `cfg` (image `busybox:stable`, command `sleep 3600`) that gets `MODE` with `valueFrom.configMapKeyRef`, imports all of `app-sec` with `envFrom`, mounts `app-file` at `/etc/app`, and mounts `app-cfg` key `LOG_LEVEL` alone at `/etc/level` using `subPath`. The reference solution is below, but type your own first.

3. **Apply it and look from inside the container.**
   ```bash
   kubectl apply -f config-pod.yaml
   kubectl exec cfg -- env | grep -E 'MODE|DB_|API_'
   kubectl exec cfg -- cat /etc/app/app.conf /etc/level
   ```
   You should see roughly:
   ```text
   MODE=lab
   DB_PASSWORD=s3cret
   API_TOKEN=abc123
   listen 8080;
   workers 2;
   debug
   ```
   `kubectl exec cfg -- cmd` runs a command inside the container; everything after `--` is the command. If the pod stays at `ContainerCreating`, describe it and read the Events: a missing ConfigMap or Secret name shows up there.
   ```bash
   kubectl describe pod cfg
   ```

4. **Change both ConfigMaps and see who notices.** Edit each one. In `app-cfg` change `MODE: lab` to `prod` and `LOG_LEVEL: debug` to `warn`; in `app-file` change `workers 2;` to `workers 4;`:
   ```bash
   kubectl edit cm app-cfg
   kubectl edit cm app-file
   ```
   Wait about a minute (up to two), then look again:
   ```bash
   kubectl exec cfg -- cat /etc/app/app.conf /etc/level
   kubectl exec cfg -- env | grep MODE
   ```
   `/etc/app/app.conf` now shows `workers 4;`. `/etc/level` still says `debug` (the `subPath` copy never refreshes) and the env var still says `MODE=lab` (fixed when the container started). Write this in `~/k8s-lab/notes/week-03.md` as your own rule of thumb.

5. **Decode a Secret the way an attacker would**, to see why RBAC matters:
   ```bash
   kubectl get secret app-sec -o jsonpath='{.data.DB_PASSWORD}' | base64 -d; echo
   ```
   You should see `s3cret`. Anyone who can run `get secret` can do this. (`base64 -d` decodes; the `echo` adds a newline.)

6. **Make a TLS Secret and an immutable ConfigMap.**
   ```bash
   openssl req -x509 -nodes -newkey rsa:2048 -days 30 -subj "/CN=web.lab.test" -keyout tls.key -out tls.crt
   kubectl create secret tls web-tls --cert=tls.crt --key=tls.key
   kubectl create configmap frozen --from-literal=A=1 --dry-run=client -o yaml | \
     sed '/^data:/i immutable: true' | kubectl apply -f -
   kubectl patch cm frozen -p '{"data":{"A":"2"}}'     # refused
   rm tls.key tls.crt
   ```
   `openssl req -x509` makes a self-signed certificate for 30 days. The `sed` command inserts the line `immutable: true` before the `data:` line (`i` means "insert before"). The patch should be refused with something like ``data: Forbidden: field is immutable when `immutable` is set``. Delete the key and cert files afterwards so they cannot be committed by accident.

7. **Break it on purpose: a missing key.** Make a copy `cfg-bad.yaml` of your pod, rename it `cfg-bad`, and change `key: MODE` to `key: NOPE`. Apply it:
   ```bash
   kubectl apply -f cfg-bad.yaml
   kubectl get pod cfg-bad
   kubectl describe pod cfg-bad | tail -8
   ```
   You should see `CreateContainerConfigError`, and an event like `Error: couldn't find key NOPE in ConfigMap wl/app-cfg`. That is the status you get when a referenced key is absent. Add `optional: true` under `configMapKeyRef`. A pod's env cannot be changed in place, so delete the pod and apply the file again. The pod then starts, with `MODE` simply unset.
   ```bash
   kubectl delete pod cfg-bad
   kubectl apply -f cfg-bad.yaml
   ```

8. **Commit the pod manifest (not the Secret).**
   ```bash
   kubectl delete pod cfg-bad
   git add config-pod.yaml && git commit -m "feat: configmap and secret injection lab"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml config-pod.yaml
apiVersion: v1
kind: Pod
metadata:
  name: cfg
spec:
  containers:
    - name: app
      image: busybox:stable
      command: ["sleep", "3600"]
      env:
        - name: MODE
          valueFrom:
            configMapKeyRef:
              name: app-cfg
              key: MODE
      envFrom:
        - secretRef:
            name: app-sec
      volumeMounts:
        - name: conf
          mountPath: /etc/app
        - name: level
          mountPath: /etc/level
          subPath: LOG_LEVEL
  volumes:
    - name: conf
      configMap:
        name: app-file
    - name: level
      configMap:
        name: app-cfg
```
:::

### Check yourself
:::details You changed a ConfigMap and the app didn't notice. Name three possible reasons.
It reads the value from an environment variable, which is fixed at start. It uses a `subPath` mount, which never refreshes. The app reads the file only once at startup. Or the kubelet's refresh delay (up to a minute or two) has not passed yet.
:::

:::details What does base64 protect against, and what doesn't it protect against?
It only protects against binary data breaking YAML or JSON. It does not protect against anyone who can read the Secret; `base64 -d` reveals it instantly. Real protection is RBAC and encryption at rest.
:::

:::details How do you change the value in an immutable ConfigMap?
You cannot. Create a new ConfigMap with a new name, point the Deployment at it, and delete the old one.
:::

### Extra reading (optional, not needed to finish today)
- The official task page [Configure a Pod to Use a ConfigMap](https://kubernetes.io/docs/tasks/configure-pod-container/configure-pod-configmap/) has many small examples. About 20 minutes.

Docs: cm sec cfgpod secenv

## Day 3: Requests, limits, QoS and quotas
Goal: Predict how a pod will be scheduled, throttled or killed from its resources, and set namespace-wide guard rails.

:::note
**Outside reading needed today: none.** Everything is on this page. One exercise pulls a small test image (`polinux/stress`) from Docker Hub, which your cluster downloads for you.
:::

### Learn (25 min)

#### The problem: pods share one machine
Your node has a fixed amount of CPU and memory. If every pod could take whatever it liked, one greedy pod would starve the rest, and the scheduler would have no way to know whether a new pod fits. So each container can state its needs in two numbers, and the cluster uses them in three different ways.

#### The restaurant booking analogy
- A **request** is a table reservation: "I need a table for 4". The scheduler (the host) will only seat you at a restaurant (node) that still has a free table for 4. Reserving a table does not mean you eat 4 people's worth of food; it only reserves space.
- A **limit** is the cap on what you may order. Go over it and the restaurant steps in. How it steps in depends on what you exceeded:
  - **CPU** is like waiting for the kitchen: go over your CPU limit and you are **throttled** (slowed down), but nothing dies.
  - **Memory** is like table space: go over your memory limit and the kernel **kills** the container (status `OOMKilled`, "out of memory killed", exit code 137). Kubernetes then restarts it (in a loop, if it keeps happening, shown as `CrashLoopBackOff`).

Where the analogy breaks: a table you reserve but leave empty is wasted for everyone else too. That is why you should not request much more than you use.

```yaml
resources:
  requests:        # used by the SCHEDULER to pick a node, and to decide QoS
    cpu: 100m      # 100 millicores = one tenth of a CPU core
    memory: 64Mi   # 64 mebibytes
  limits:          # enforced by the KERNEL while the container runs
    cpu: 200m      # exceed -> throttled
    memory: 128Mi  # exceed -> OOMKilled
```

#### QoS classes: who is evicted first when the node runs out of memory
Kubernetes gives every pod a **Quality of Service class**, worked out from its numbers. You never set the class directly.
- **Guaranteed:** every container has CPU *and* memory requests **equal** to limits. Evicted last.
- **Burstable:** at least one request or limit is set, but not the Guaranteed pattern. Middle.
- **BestEffort:** no requests or limits anywhere. Evicted first.

If you set only limits and no requests, Kubernetes copies the limits into the requests, so a pod whose every container has both a CPU and a memory limit is Guaranteed.

#### Namespace guard rails: LimitRange and ResourceQuota
- A **LimitRange** is a rule for each container in a namespace: default requests and limits (applied to pods that do not set their own), plus a minimum and maximum. It is checked **when a pod is created**; pods already running are not changed.
- A **ResourceQuota** is a cap on the namespace total: total CPU and memory requested, number of pods, Services and so on. If the quota covers CPU or memory, every new pod must state them (or get them from a LimitRange), or it is rejected.

A subtle point: when a quota is exceeded by a **Deployment**, the Deployment's ReplicaSet fails to create the pod, so the pod never exists and you will not see it as Pending. The reason is in the ReplicaSet's events.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Request | What the scheduler reserves for the container |
| Limit | The cap the kernel enforces while it runs |
| Millicore (`m`) | A thousandth of a CPU core; `100m` = 0.1 core |
| Mi / Gi | Mebibytes / gibibytes of memory |
| OOMKilled | Container killed for using more memory than its limit |
| Throttled | Slowed down for exceeding its CPU limit |
| QoS class | Guaranteed, Burstable or BestEffort: eviction order |
| LimitRange | Per-container defaults and min/max in a namespace |
| ResourceQuota | A cap on a namespace's total usage |

### Do
1. **Create three pods that differ only in resources, and read their QoS class.**
   ```bash
   cd ~/k8s-lab/phase-02-cka-core/week-03
   kubectl run be --image=nginx:stable
   kubectl run bu --image=nginx:stable --dry-run=client -o yaml > bu.yaml
   kubectl run gu --image=nginx:stable --dry-run=client -o yaml > gu.yaml
   ```
   Edit `bu.yaml`: replace `resources: {}` with requests of cpu `50m` and memory `64Mi` only. Edit `gu.yaml`: requests and limits both cpu `100m`, memory `128Mi`. For example:
   ```yaml
       resources:
         requests: {cpu: 100m, memory: 128Mi}
         limits:   {cpu: 100m, memory: 128Mi}
   ```
   Then:
   ```bash
   kubectl apply -f bu.yaml -f gu.yaml
   kubectl get pod be bu gu -o custom-columns=NAME:.metadata.name,QOS:.status.qosClass
   ```
   You should see `be BestEffort`, `bu Burstable` and `gu Guaranteed`. If you get a YAML error, check that `resources:` sits at the same indentation as `image:`.

2. **See what the node has left to give.**
   ```bash
   kubectl describe node | sed -n '/Allocated resources/,/Events/p'
   ```
   You should see a small table like `cpu 450m (11%)  200m (5%)` for requests and limits. "Allocated" is the total of all pod **requests** (not real usage): that is what the scheduler subtracts from the node's capacity.

3. **Break it on purpose: an OOM kill.** A pod whose container allocates more memory than its limit. `polinux/stress` is a test image that eats memory on command:
   ```bash
   cat <<'EOF' | kubectl apply -f -
   apiVersion: v1
   kind: Pod
   metadata:
     name: oom
   spec:
     containers:
       - name: stress
         image: polinux/stress
         command: ["stress", "--vm", "1", "--vm-bytes", "150M", "--vm-hang", "1"]
         resources:
           limits:
             memory: 100Mi
   EOF
   kubectl get pod oom -w
   ```
   (`--vm-bytes 150M` asks the container to use 150 MB while the limit is 100 MiB.) Within seconds you should see `OOMKilled`, then `CrashLoopBackOff`. Press `Ctrl+C`, then read the proof:
   ```bash
   kubectl describe pod oom | grep -A6 'Last State'
   ```
   You should see `Reason: OOMKilled` and `Exit Code: 137`. Exit code 137 means "killed by signal 9". Delete it:
   ```bash
   kubectl delete pod oom
   ```

4. **Watch CPU throttling.** Run a pod that burns CPU with a 100m limit:
   ```bash
   cat <<'EOF' | kubectl apply -f -
   apiVersion: v1
   kind: Pod
   metadata:
     name: burn
   spec:
     containers:
       - name: burn
         image: busybox:stable
         command: ["sh", "-c", "while :; do :; done"]
         resources:
           limits:
             cpu: 100m
   EOF
   sleep 60; kubectl top pod burn
   ```
   `kubectl top` reads from metrics-server (K3s includes it). Allow a minute for the first numbers. You should see about `100m` under CPU: the loop wants a whole core but is held to a tenth. The pod stays Running; throttled, not killed. If you see `error: metrics not available yet`, wait 30 seconds more. Delete it:
   ```bash
   kubectl delete pod burn
   ```

5. **Create a namespace with guard rails.** Write `limits.yaml` with a LimitRange (default request `100m`/`64Mi`, default limit `200m`/`128Mi`, max `1` CPU and `512Mi` per container) and a ResourceQuota (`requests.cpu: "1"`, `requests.memory: 1Gi`, `limits.memory: 2Gi`, `pods: "5"`). The reference solution is below; try first. Then:
   ```bash
   kubectl create namespace capped
   kubectl apply -n capped -f limits.yaml
   kubectl -n capped run p1 --image=nginx:stable
   kubectl -n capped get pod p1 -o jsonpath='{.spec.containers[0].resources}{"\n"}'
   kubectl describe quota -n capped
   ```
   You should see that `p1` was given resources you never wrote, like `{"limits":{"cpu":"200m","memory":"128Mi"},"requests":{"cpu":"100m","memory":"64Mi"}}`: the LimitRange filled them in. The quota description shows a table `Used` against `Hard`, with `pods 1 / 5`.

6. **Break it on purpose: hit the quota.** Scale past it:
   ```bash
   kubectl -n capped create deploy many --image=nginx:stable --replicas=8
   kubectl -n capped get pods
   kubectl -n capped get deploy many
   ```
   You should see only four `many` pods running (plus `p1` is five in total) and `READY 4/8`. The other four are not Pending. They do not exist. Find out why in the ReplicaSet, not the pod list:
   ```bash
   kubectl -n capped describe rs | grep -i -A2 'quota\|FailedCreate'
   ```
   You should see an event like `Error creating: pods "many-7d6f..." is forbidden: exceeded quota: capped, requested: pods=1, used: pods=5, limited: pods=5`.

7. **Break it again: a container bigger than the max.** Create a pod in `capped` with `requests` and `limits` of `cpu: "2"` (for example using the `burn` YAML with `namespace: capped` and `cpu: "2"`). You should see a rejection like `maximum cpu usage per Container is 1, but limit is 2` and no pod at all.

8. **Add a break/fix scenario to `drills/` and commit.** The `cat` command writes the drill file; the `Setup` lines let you rebuild the scenario later if the namespace is gone:
   ```bash
   cd ~/k8s-lab && mkdir -p drills/breakfix
   cat > drills/breakfix/01-quota.md <<'EOF'
   # Task (5 min)
   Namespace capped: a Deployment "many" wants 8 replicas but only some run.
   Find why and make all 8 run without deleting the quota.
   # Check
   kubectl -n capped get deploy many shows 8/8
   # Setup (run from ~/k8s-lab, only if the namespace is gone)
   kubectl create ns capped
   kubectl apply -n capped -f phase-02-cka-core/week-03/limits.yaml
   kubectl -n capped run p1 --image=nginx:stable
   kubectl -n capped create deploy many --image=nginx:stable --replicas=8
   EOF
   git add . && git commit -m "feat: QoS, LimitRange and ResourceQuota lab"
   ```
   Leave the `capped` namespace and its `many` Deployment in place. Next week you fix this scenario against them. (The fix is to raise `pods` in the quota to 9; the other limits are big enough.) For reference, this is how you would do it:
   ```bash
   kubectl edit quota capped -n capped
   ```

:::details Stuck? Reference solution (write yours first)
```yaml limits.yaml
apiVersion: v1
kind: LimitRange
metadata:
  name: defaults
spec:
  limits:
    - type: Container
      defaultRequest:
        cpu: 100m
        memory: 64Mi
      default:
        cpu: 200m
        memory: 128Mi
      max:
        cpu: "1"
        memory: 512Mi
---
apiVersion: v1
kind: ResourceQuota
metadata:
  name: capped
spec:
  hard:
    requests.cpu: "1"
    requests.memory: 1Gi
    limits.memory: 2Gi
    pods: "5"
```
`defaultRequest` is the request given to containers that set none; `default` is the limit given to containers that set none.
:::

### Check yourself
:::details A container uses more memory than its limit. What happens, and where do you see it?
The kernel kills it (OOMKilled, exit code 137) and the kubelet restarts it. You see `OOMKilled` under `Last State` in `kubectl describe pod`, and `CrashLoopBackOff` if it keeps happening.
:::

:::details Which QoS class does a pod get if it sets only limits? (Try it.)
Guaranteed, when both CPU and memory limits are set on every container, because Kubernetes copies limits into requests when requests are missing.
:::

:::details Why do pods blocked by a quota not show up as Pending pods?
The API server refuses to create them in the first place, so they never exist. The ReplicaSet just logs a `FailedCreate` event, which you read with `kubectl describe rs`.
:::

### Extra reading (optional, not needed to finish today)
- The official [Configure Quality of Service for Pods](https://kubernetes.io/docs/tasks/configure-pod-container/quality-service-pod/) task shows each class with its resulting QoS read back. About 15 minutes.

Docs: res qos lr quota

## Day 4: The Horizontal Pod Autoscaler
Goal: Scale a Deployment automatically on CPU, watch it scale up under load and back down afterwards.

:::note
**Outside reading needed today: none.** Everything is on this page. The example app image (`registry.k8s.io/hpa-example`) is downloaded by your cluster.
:::

### Learn (20 min)

#### The problem: traffic is not constant
With a fixed `replicas: 3` you either pay for capacity you do not need at 3am, or you run out of it at lunchtime. You want the number of pods to follow demand without you watching. The **Horizontal Pod Autoscaler (HPA)** does that: "horizontal" means adding more pods, as opposed to giving one pod more CPU.

#### The thermostat analogy
An HPA is a thermostat for your Deployment. You set a target ("keep average CPU around 50% of what each pod requested"). Every 15 seconds the thermostat measures, and if the room is too hot it turns the heating up (more pods), and if it is too cold it turns it down (fewer pods). Like a real thermostat, it is deliberately slow to turn things *down* so it does not flip back and forth.

The analogy breaks in one way: a thermostat reacts to temperature, but an HPA reacts to usage **as a percentage of the pod's request**. So a pod with no CPU request has no 100% to measure against.

#### The formula
```text
desired replicas = ceil( current replicas  x  current usage / target )
```
(`ceil` means round up.) Worked example: 2 pods, average usage 90% of request, target 50%: `ceil(2 x 90 / 50) = ceil(3.6) = 4`. If the ratio is within 10% of 1.0, the HPA does nothing (a tolerance, to avoid twitching). Results are clamped to your `minReplicas` and `maxReplicas`.

#### Where the numbers come from
```text
pods  --> kubelet --> metrics-server --> API server --> HPA controller
                                    (the same source as `kubectl top`)
```
K3s ships **metrics-server**. If `kubectl top pod` prints numbers, the HPA can see them. If it prints `error: Metrics API not available`, the HPA cannot work either.

#### Reading an HPA
```yaml hpa.yaml, annotated
apiVersion: autoscaling/v2            # v2 is the current API; v1 only supports CPU
kind: HorizontalPodAutoscaler
metadata:
  name: php-apache
spec:
  scaleTargetRef:                     # WHAT to scale
    apiVersion: apps/v1
    kind: Deployment
    name: php-apache
  minReplicas: 1                      # never fewer than this
  maxReplicas: 6                      # never more than this
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization           # percentage of the pod's request
          averageUtilization: 50
  behavior:                           # optional: how fast to move
    scaleDown:
      stabilizationWindowSeconds: 60  # use the highest recommendation of the last 60 s
```
By default scale-down waits 300 seconds (the stabilisation window) before it removes pods. The lab shortens it to 60 so you are not waiting five minutes.

One more trap: the HPA **owns** the replica count. If a manifest in git says `replicas: 2` and you re-apply it (or a GitOps tool does), you fight the HPA. Leave `replicas` out of the manifest of any autoscaled Deployment.

#### Words you just met

| Word | Plain meaning |
|---|---|
| HPA | Controller that changes a Deployment's replica count based on metrics |
| metrics-server | Component that collects CPU and memory use from kubelets |
| Utilisation | Usage as a percentage of the pod's request |
| Stabilisation window | How long the HPA waits before scaling down |
| `scaleTargetRef` | The object the HPA controls |

### Do
1. **Deploy the sample app, with a CPU request.** It is a tiny PHP page that burns CPU on every request.
   ```bash
   cd ~/k8s-lab/phase-02-cka-core/week-03
   kubectl create deployment php-apache --image=registry.k8s.io/hpa-example --port=80
   kubectl set resources deploy/php-apache --requests=cpu=200m --limits=cpu=500m
   kubectl expose deploy php-apache --port=80
   kubectl rollout status deploy/php-apache
   kubectl top pod
   ```
   You should see `deployment "php-apache" successfully rolled out` and a line like `php-apache-6d8f... 1m 8Mi` (`1m` of CPU means almost idle). If `top` says `metrics not available yet`, wait a minute and retry.

2. **Create the HPA imperatively first, look at it, then delete it.**
   ```bash
   kubectl autoscale deployment php-apache --cpu-percent=50 --min=1 --max=6
   kubectl get hpa php-apache -o yaml | less
   kubectl delete hpa php-apache
   ```
   `autoscale` is the shortcut. The YAML you read shows the same fields as the annotated version (press `q` to leave `less`). You do this so you know what to write by hand next.

3. **Write `hpa.yaml` yourself** with `autoscaling/v2`: target the Deployment, min 1, max 6, average CPU utilisation 50%, and a `behavior.scaleDown.stabilizationWindowSeconds` of 60 so you don't wait five minutes. Apply it:
   ```bash
   kubectl apply -f hpa.yaml
   kubectl get hpa php-apache
   ```
   You should see roughly `TARGETS cpu: 0%/50%`, `MINPODS 1`, `MAXPODS 6`, `REPLICAS 1`. For the first 30 seconds the target may read `<unknown>/50%`; that is normal while metrics arrive.

4. **Generate load in a second terminal and watch it scale.** Terminal B runs a pod that fetches the page in a tight loop (`--rm` deletes the pod when you stop it):
   ```bash
   kubectl run load --rm -it --image=busybox:stable --restart=Never -- \
     /bin/sh -c "while sleep 0.01; do wget -q -O- http://php-apache; done"
   ```
   Terminal A:
   ```bash
   kubectl get hpa php-apache -w
   ```
   Over 1 to 3 minutes you should see the target climb, e.g. `cpu: 250%/50%`, and the `REPLICAS` column go up in steps: 1, 4, 6. Each step is the formula applied again. Also list the new pods from a third terminal, or after the watch:
   ```bash
   kubectl get pods -l app=php-apache
   ```

5. **Stop the load** with `Ctrl+C` in Terminal B. In Terminal A watch the target drop to about `0%/50%` and, after the 60-second stabilisation window, the replicas fall back toward 1 (it removes a few at a time). Write in `notes/week-03.md` how long scale-down really took.

6. **Break it on purpose: no CPU request.** Create a copy of the app with no resources at all, give it an HPA, and read why it cannot work:
   ```bash
   kubectl create deployment bare --image=registry.k8s.io/hpa-example --port=80
   kubectl autoscale deployment bare --cpu-percent=50 --min=1 --max=3
   sleep 45; kubectl get hpa bare
   kubectl describe hpa bare | tail -12
   ```
   You should see `TARGETS <unknown>/50%` and in the events or conditions a message like `failed to get cpu utilization: missing request for cpu in container ... of Pod ...`. Without a request the HPA has nothing to divide by. Fix it by giving the Deployment a request, then watch the target become a number:
   ```bash
   kubectl set resources deploy/bare --requests=cpu=100m
   kubectl get hpa bare -w
   ```
   (A pod that has a limit but no request also works, because Kubernetes copies the limit into the request, so the test needs a pod with neither.)

7. **Clean up and commit.**
   ```bash
   kubectl delete deploy bare php-apache; kubectl delete svc php-apache; kubectl delete hpa --all
   git add hpa.yaml && git commit -m "feat: autoscaling/v2 HPA lab"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml hpa.yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: php-apache
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: php-apache
  minReplicas: 1
  maxReplicas: 6
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 50
  behavior:
    scaleDown:
      stabilizationWindowSeconds: 60
```
:::

### Check yourself
:::details Two pods each request 200m and use 300m. The target is 50%. How many replicas does the HPA want?
Usage is 300/200 = 150% of the request. `ceil(2 x 150 / 50) = ceil(6) = 6` replicas (if `maxReplicas` allows it).
:::

:::details Why does an HPA on a pod without CPU requests show `<unknown>`?
Utilisation is a percentage of the request. With no request there is nothing to divide by, so the HPA cannot compute a number and does nothing.
:::

:::details What goes wrong if your GitOps manifest says `replicas: 2` and an HPA is attached?
Every time the manifest is re-applied, the replica count snaps back to 2 and the HPA has to scale it up again. The two controllers fight. Leave `replicas` out of the manifest.
:::

### Extra reading (optional, not needed to finish today)
- The official [HorizontalPodAutoscaler Walkthrough](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale-walkthrough/) uses this same app. Read "Create the HorizontalPodAutoscaler" and "Increase the load". About 25 minutes.

Docs: hpa hpawalk res

## Day 5: Jobs, CronJobs, init and sidecar containers
Goal: Run work to completion, on a schedule, and in the right order inside a pod.

:::note
**Outside reading needed today: none.** Everything is on this page. The Perl image used in step 1 is downloaded by your cluster.
:::

### Learn (20 min)

#### The problem: not everything runs forever
A Deployment keeps a program alive forever: if it exits, Kubernetes restarts it. That is wrong for a task that should *finish*: a database backup, a report, converting a file. If a Deployment ran `backup.sh` it would run it again and again every time it ended. You need objects that treat "exited successfully" as the goal.

#### The kitchen analogy
- A **Job** is a one-off order: "bake 6 cakes, 2 ovens at a time, and if an oven breaks, retry up to twice". When 6 cakes are done, the order is closed.
- A **CronJob** is a standing order on a calendar: "every night at 2, place a new one-off order". It creates a Job on a schedule.
- An **init container** is prep work before the restaurant opens: wash vegetables, then chop them, in that order, finished before service starts.
- A **sidecar** is a helper who works beside the cook all service, for example a runner carrying the dirty plates away. It starts before the cook and keeps going alongside.

#### Job fields
```yaml
spec:
  completions: 6          # how many pods must SUCCEED in total
  parallelism: 2          # how many may run at once
  backoffLimit: 2         # how many failures to tolerate before giving up
  activeDeadlineSeconds: 300   # hard time limit for the whole Job (optional)
  template:
    spec:
      restartPolicy: Never    # a Job pod must be Never or OnFailure; Always is not allowed
```
`restartPolicy: Never` means a failed pod is replaced by a **new pod**. `OnFailure` restarts the container inside the same pod. After `backoffLimit` failures the Job is marked failed with reason `BackoffLimitExceeded`. Retries wait 10 seconds, then 20, 40...

#### CronJob fields
A CronJob has a **schedule** in cron syntax: five fields, `minute hour day-of-month month day-of-week`. `*/5 * * * *` means "every five minutes", `0 2 * * *` means "at 02:00 every day". Other fields:
- `concurrencyPolicy`: what if the last run is still going? `Allow` (start another anyway), `Forbid` (skip this one), `Replace` (kill the old one, start the new).
- `successfulJobsHistoryLimit` / `failedJobsHistoryLimit`: how many finished Jobs to keep for you to read logs from.

#### Init containers and sidecars
Pods can have containers that start in a strict order:
```text Pod startup order
1. initContainers run ONE AT A TIME, each must finish (exit 0)
     prep            (a normal init container: runs, exits)
     logger          (restartPolicy: Always => a NATIVE SIDECAR: starts, stays running)
2. containers start, after the init ones are done or, for a sidecar, started
     app
```
A **native sidecar** is declared in `initContainers` with `restartPolicy: Always`. Because it is an init container it starts before the app and, unlike classic init containers, keeps running next to it. (This is the modern, GA feature for log shippers and proxies. It replaces the old trick of just listing a second ordinary container, which had no start-order guarantee.)

Containers in a pod share volumes. An `emptyDir` volume is a scratch folder that lives as long as the pod, which is how the init container leaves something for the others.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Job | Runs pods until enough have succeeded |
| CronJob | Creates Jobs on a schedule |
| `completions` / `parallelism` | Total successes needed / how many at once |
| `backoffLimit` | Failures tolerated before the Job gives up |
| Init container | Runs and finishes before the app starts |
| Sidecar | A helper container that runs beside the app |
| `emptyDir` | A scratch folder shared by a pod's containers |

### Do
1. **A parallel Job.** Generate it (note `$do` before `--`), then edit it:
   ```bash
   cd ~/k8s-lab/phase-02-cka-core/week-03
   kubectl create job pi --image=perl:5.34 $do -- perl -Mbignum=bpi -wle 'print bpi(500)' > job.yaml
   vim job.yaml
   ```
   Under `spec:` (at the same indent as `template:`) add `completions: 6`, `parallelism: 2` and `backoffLimit: 2`. Then:
   ```bash
   kubectl apply -f job.yaml
   kubectl get pods -l job-name=pi -w
   kubectl logs job/pi | head -c 80; echo
   ```
   You should see two pods at a time go `Running` then `Completed`, until six are `Completed` (Ctrl+C to stop the watch). The log shows `3.14159265358979323846...`. Check the Job. It should show `COMPLETIONS 6/6`:
   ```bash
   kubectl get job pi
   ```

2. **Break it on purpose: a Job that fails.** Write `fail.yaml`:
   ```yaml
   apiVersion: batch/v1
   kind: Job
   metadata:
     name: fail
   spec:
     backoffLimit: 2
     template:
       spec:
         restartPolicy: Never
         containers:
           - name: c
             image: busybox:stable
             command: ["sh", "-c", "exit 1"]
   ```
   ```bash
   kubectl apply -f fail.yaml
   kubectl get pods -l job-name=fail -w
   kubectl describe job fail | tail -8
   ```
   You should see three pods created (the first run plus two retries) with `Error` status, with gaps of 10 and then 20 seconds, then the Job event `BackoffLimitExceeded` / `Job has reached the specified backoff limit`. Delete both Jobs:
   ```bash
   kubectl delete job fail pi
   ```

3. **A CronJob every minute that keeps only two successful Jobs and never overlaps.**
   ```bash
   kubectl create cronjob tick --image=busybox:stable --schedule="*/1 * * * *" $do -- date > cron.yaml
   vim cron.yaml     # add concurrencyPolicy: Forbid and successfulJobsHistoryLimit: 2 under spec
   kubectl apply -f cron.yaml
   kubectl get cronjob,job -w
   ```
   The two new lines sit under `spec:`, beside `schedule:`. Within a minute you should see a Job named `tick-<number>` appear and complete. After four minutes only two completed Jobs remain. Press `Ctrl+C`. Run the schedule by hand, which is handy in exams:
   ```bash
   kubectl create job tick-now --from=cronjob/tick
   kubectl logs job/tick-now
   ```
   The output is the date in the container.

4. **Write `init-sidecar.yaml`:** a pod `order` with an init container `prep` that writes `ready` to a shared `emptyDir`, a native sidecar (an init container with `restartPolicy: Always`) `logger` that tails a log file, and an app container `app` that appends a line to that log every 5 seconds. The reference solution is below; try it yourself first. Apply it and watch the start-up order:
   ```bash
   kubectl apply -f init-sidecar.yaml
   kubectl get pod order -w
   ```
   You should see the STATUS go roughly `Init:0/2`, then `Init:1/2`, then `PodInitializing`, then `Running` with `READY 2/2` (the sidecar and the app; the finished init container is not counted). `Ctrl+C` to stop.

5. **Check each part.**
   ```bash
   kubectl logs pod/order -c prep
   kubectl logs pod/order -c logger -f
   kubectl get pod order -o jsonpath='{.status.initContainerStatuses[*].name}{"\n"}'
   ```
   `prep` prints nothing (it only wrote a file; that is fine). `logger -f` prints lines like `Tue Jan 7 10:00:05 UTC 2026 ready` every 5 seconds: the app writes, the sidecar reads, both through the shared folder (stop with `Ctrl+C`). The last command lists `prep logger`.

6. **Break it: an init container that never finishes.** Copy the file to `init-stuck.yaml`, rename the pod `stuck`, and change `prep`'s command to `["sleep", "3600"]`. Apply it and look:
   ```bash
   kubectl apply -f init-stuck.yaml
   kubectl get pod stuck
   kubectl describe pod stuck | tail -10
   ```
   The pod sits at `Init:0/2` forever. The app and sidecar never start because the first init container never ends. That is what a "waiting for a dependency" init container looks like when its dependency is missing. Delete it:
   ```bash
   kubectl delete pod stuck
   ```

7. **Clean up and commit.** Delete the CronJob so it stops creating Jobs, then commit:
   ```bash
   kubectl delete cronjob tick; kubectl delete job --all; kubectl delete pod order
   git add . && git commit -m "feat: jobs, cronjobs, init and sidecar containers"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml init-sidecar.yaml
apiVersion: v1
kind: Pod
metadata:
  name: order
spec:
  initContainers:
    - name: prep
      image: busybox:stable
      command: ["sh", "-c", "echo ready > /work/state"]
      volumeMounts: [{name: work, mountPath: /work}]
    - name: logger
      image: busybox:stable
      restartPolicy: Always
      command: ["sh", "-c", "touch /work/app.log; tail -f /work/app.log"]
      volumeMounts: [{name: work, mountPath: /work}]
  containers:
    - name: app
      image: busybox:stable
      command: ["sh", "-c", "while true; do echo \"$(date) $(cat /work/state)\" >> /work/app.log; sleep 5; done"]
      volumeMounts: [{name: work, mountPath: /work}]
  volumes:
    - name: work
      emptyDir: {}
```
:::

### Check yourself
:::details A Job needs 10 completions with 3 at a time. Which two fields do you set?
`completions: 10` and `parallelism: 3`.
:::

:::details What does `concurrencyPolicy: Replace` do when a run is still going?
It cancels the running Job and starts the new one in its place. `Forbid` skips the new run instead, and `Allow` runs both.
:::

:::details Why is a native sidecar declared under `initContainers`?
Because init containers start in order, before the app. Adding `restartPolicy: Always` tells Kubernetes not to wait for it to finish but to keep it running beside the app, so it is guaranteed to be up first and shut down last.
:::

### Extra reading (optional, not needed to finish today)
- [Running Automated Tasks with a CronJob](https://kubernetes.io/docs/tasks/job/automated-tasks-with-cron-jobs/) is a short official walkthrough. About 10 minutes.

Docs: job cron init sidecar

## Day 6 (weekend): Helm and Kustomize for real, then review
Goal: Package your own app as a small Helm chart, layer Kustomize patches on an upstream app, and finish the week with a timed review. Allow about 3 hours.

:::note
**Outside reading needed today: none.** You met both tools in week 2; today's page re-teaches what you need and has the worked answers for the timed review. The links at the bottom are extra.
:::

### Learn (25 min)

#### The problem: one app, many settings
You already know the issue from week 2: the same app needs slightly different YAML in different places. Helm and Kustomize solve it in opposite ways, and knowing which to reach for is half of today.

#### Mail merge versus tracked changes
- **Helm is mail merge.** You write a template letter with blanks (`Dear {{ .Values.name }}`), keep the answers in `values.yaml`, and the tool fills the blanks to produce the final YAML. Good for software you install from other people, and when you need logic ("if ingress is enabled, add this block").
- **Kustomize is tracked changes.** You keep the original letter as plain, valid YAML and list edits on top: "change this number, add that label". Good when you own the YAML and only need per-environment differences.

You can combine them: render a chart with `helm template`, save the output, and put it under Kustomize.

#### Anatomy of a chart
```text hello/                  (created by `helm create hello`)
Chart.yaml                     name, chart version, appVersion
values.yaml                    default answers to the blanks
templates/
  deployment.yaml              YAML with {{ ... }} blanks
  service.yaml
  _helpers.tpl                 reusable snippets (names, labels)
```
Inside a template, `{{ .Values.replicaCount }}` reads a value, `{{ .Release.Name }}` is the release name you chose, and `{{ .Chart.Name }}` is from `Chart.yaml`. `| quote` wraps the result in quotes. `helm lint` checks a chart for mistakes; `helm template` prints the result without installing.

#### Two kinds of Kustomize patch
```yaml
# strategic merge patch: a PARTIAL object, merged over the original (easier to read)
spec:
  template:
    spec:
      containers:
        - name: nginx          # the name is the key that says WHICH container
          resources: {...}

# JSON 6902 patch: a precise list of edits (best for exact positions in lists)
- op: replace
  path: /spec/replicas
  value: 2
```
Rule of thumb: strategic merge when you are adding or overriding fields; JSON 6902 when you must delete something or hit an exact list index.

#### What the exam wants you to know
`helm install`, `upgrade`, `rollback`, `list`, `uninstall`, `--set key=value`, `-f values.yaml`, `-n ns --create-namespace`, and `kubectl apply -k dir`. The review below makes you do real tasks quickly with only docs, which is the skill that matters.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Template | YAML with blanks filled by Helm |
| `values.yaml` | The default answers for a chart |
| `helm lint` | Checks a chart for mistakes |
| Strategic merge patch | A partial object merged over the original |
| JSON 6902 patch | A list of precise `op`/`path`/`value` edits |
| Timed review | Tasks done against the clock, docs only |

### Do
1. **Create a chart and look inside.**
   ```bash
   cd ~/k8s-lab/phase-02-cka-core/week-03
   helm create hello
   find hello | sort
   helm template demo ./hello | less
   helm lint ./hello
   ```
   `helm create` writes a working skeleton for an nginx web app. You should see `Chart.yaml`, `values.yaml`, a `templates/` folder, and `helm lint` printing `1 chart(s) linted, 0 chart(s) failed` (maybe with an INFO about the icon, which is fine). `less` shows plain Kubernetes YAML: a ServiceAccount, Service and Deployment.

2. **Make it yours.** In `hello/values.yaml` set `replicaCount: 2`, `image.tag: stable`, and add a new value `message: "hello"` at the top level. In `hello/templates/deployment.yaml`, inside the container (under `image:`), add:
   ```yaml
             env:
               - name: MESSAGE
                 value: {{ .Values.message | quote }}
   ```
   Match the indentation of the other container fields (`image:`, `imagePullPolicy:`). Then:
   ```bash
   helm template demo ./hello | grep -B1 -A2 MESSAGE
   helm install hello ./hello -n charts --create-namespace --set message="first"
   kubectl -n charts rollout status deploy/hello
   helm upgrade hello ./hello -n charts --set message="second"
   kubectl -n charts rollout status deploy/hello
   kubectl -n charts exec deploy/hello -- printenv MESSAGE
   helm rollback hello 1 -n charts
   helm list -A
   ```
   You should see `value: "first"` in the template output, `STATUS: deployed`, and `printenv` printing `second`. After the rollback (a third revision) `printenv` on a new pod would print `first`; `helm list -A` shows `REVISION 3`. `-n charts --create-namespace` puts the release in a new namespace called `charts`.

3. **Break it on purpose: a template error.** Put `{{ .Values.missing.field }}` into `deployment.yaml` (e.g. as another env value) and run:
   ```bash
   helm template demo ./hello
   ```
   You should see an error like `Error: ... nil pointer evaluating interface {}.field`: the value `missing` does not exist, so asking for a field inside it fails. The error names the file and line. Fix it and re-run `helm lint ./hello`.

4. **Overlay a manifest with Kustomize.** Make a base from today's Day 1 manifest, and an overlay with a patch and an image change:
   ```bash
   cd ~/k8s-lab
   mkdir -p apps/shop/base apps/shop/overlays/lab-k3s
   cp phase-02-cka-core/week-03/rollout.yaml apps/shop/base/deployment.yaml
   ```
   Write `apps/shop/base/kustomization.yaml` listing `deployment.yaml` as a resource. Then write the patch file and an overlay `kustomization.yaml` that points at `../../base`, includes the patch, and changes the image tag with `images:`:
   ```yaml apps/shop/overlays/lab-k3s/resources-patch.yaml
   apiVersion: apps/v1
   kind: Deployment
   metadata:
     name: shop
   spec:
     template:
       spec:
         containers:
           - name: nginx
             resources:
               requests: {cpu: 50m, memory: 64Mi}
               limits: {memory: 128Mi}
   ```
   ```yaml apps/shop/overlays/lab-k3s/kustomization.yaml
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   resources:
     - ../../base
   patches:
     - path: resources-patch.yaml
   images:
     - name: nginx
       newTag: "1.28"
   ```

5. **Preview and apply it.**
   ```bash
   kubectl kustomize apps/shop/overlays/lab-k3s
   kubectl apply -k apps/shop/overlays/lab-k3s
   kubectl get deploy shop -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'
   ```
   The preview should show your Deployment with the resources block added and `image: nginx:1.28`. The last command prints `nginx:1.28`. Break it: change the patch's `name: nginx` to `name: ngnix`. Strategic merge matches containers by name, so you will see the preview contain a *second* container named `ngnix` with no image, and `apply` is refused. Fix it.

6. **Timed review (45 minutes, docs only).** First create a namespace `review` and make it your default (the first line of the worked answers does both). Do every task there, verify each one, and write down your time for each. Worked answers are in the box below, so only open them after you try.
   - Create a Deployment `api` with `nginx:1.27`, 3 replicas, `maxUnavailable: 0`, then update it to `nginx:1.28` and roll back. (6 min)
   - Create a ConfigMap from two literals and mount it as files at `/config` in a pod. (5 min)
   - Give the namespace a LimitRange with default memory limit `256Mi` and prove a new pod gets it. (5 min)
   - Create an HPA for `api`: 2 to 5 replicas at 60% CPU. (4 min)
   - Create a CronJob that runs `date` every 10 minutes and never overlaps. (4 min)

7. **Write the notes and merge.** Write `notes/week-03.md` (what you learned, your review times, mistakes), commit, push, open a pull request with what you learned in the description, and merge it. If `gh` is not set up, open the pull request on github.com instead:
   ```bash
   cd ~/k8s-lab
   git add . && git commit -m "notes: week 3 workloads" && git push -u origin phase-02/week-03-workloads
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```
   Clean up the cluster, and point your default namespace back at `default` (the review ran in `review`, which you are about to delete). `wl` holds the rest of this week's practice objects, which are all in git now:
   ```bash
   helm uninstall hello -n charts
   kubectl delete ns charts review wl
   kubectl config set-context --current --namespace=default
   ```
   Keep the `capped` namespace and its `many` Deployment: next week you fix the break/fix scenario you wrote on Day 3 against it.

:::details Stuck? Reference solution for the review tasks
```bash
k create ns review; k config set-context --current --namespace=review
k create deploy api --image=nginx:1.27 --replicas=3 $do > api.yaml
# add under spec: strategy: {type: RollingUpdate, rollingUpdate: {maxUnavailable: 0}}
k apply -f api.yaml && k set image deploy/api nginx=nginx:1.28 && k rollout undo deploy/api
k rollout history deploy/api
k create cm conf --from-literal=a=1 --from-literal=b=2
k run c --image=busybox:stable $do -- sleep 3600 > c.yaml
# add volumes: [{name: conf, configMap: {name: conf}}] and
# volumeMounts: [{name: conf, mountPath: /config}], then:
k apply -f c.yaml
k exec c -- ls /config
cat <<'EOF' | k apply -f -
apiVersion: v1
kind: LimitRange
metadata: {name: mem}
spec:
  limits:
    - type: Container
      default: {memory: 256Mi}
EOF
k run lr --image=nginx:stable && k get pod lr -o jsonpath='{.spec.containers[0].resources}'
k set resources deploy/api --requests=cpu=100m
k autoscale deploy api --min=2 --max=5 --cpu-percent=60
k create cronjob d --image=busybox:stable --schedule="*/10 * * * *" $do -- date > d.yaml
# add concurrencyPolicy: Forbid under spec, then:
k apply -f d.yaml
```
To verify each one, run these:
```bash
k rollout history deploy/api
k exec c -- ls /config
k get hpa
k get cronjob d -o yaml | grep concurrency
```
The history shows revisions; `ls` prints `a b`; the LimitRange pod printed `{"limits":{"memory":"256Mi"}...`; `k get hpa` shows `2` to `5` and a CPU target (not `<unknown>`, which is why the request is set first); and `grep` shows `Forbid`. Remember the `api` container is named `nginx` because `kubectl create deployment` names it after the image.
:::

### Check yourself
:::details When would you pick Helm over Kustomize for something you wrote yourself?
When you need real logic or many values (turn a feature on or off, loop over a list), or when you want to package it as a versioned release others can install. For simple per-environment differences, Kustomize is lighter.
:::

:::details What's the difference between a strategic merge patch and a JSON 6902 patch?
A strategic merge patch is a partial object that is merged over the original, matching list items by a key like `name`. A JSON 6902 patch is an explicit list of `op`/`path`/`value` edits, which is exact but harder to read.
:::

:::details Which review task took longest, and what would make it faster next time?
Your own answer: the common causes are not remembering where a block sits in YAML (use `kubectl explain <path> --recursive`) or typing instead of generating (use `$do`). Write the fix in `notes/week-03.md`.
:::

### Extra reading (optional, not needed to finish today)
- Helm's [Using Helm](https://helm.sh/docs/intro/using_helm/) guide explains upgrade and rollback in more depth. Read "Upgrading a Release" and "Recovering on Failure". About 15 minutes.

Docs: helmcharts helm kust kustref
