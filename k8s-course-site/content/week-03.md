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
The Workloads and Scheduling domain is 15% of the CKA, but almost every other task uses a Deployment, a ConfigMap or a resource limit somewhere. Work on lab-k3s with only the kubernetes.io docs open, as you will in the exam.

### Every week in phase 2
- Do the labs on lab-k3s and commit the manifests under `phase-02-cka-core/week-03/`.
- Practise with only the kubernetes.io docs open.
- Add one break/fix scenario to `drills/` and fix it a week later without notes.

## Day 1: Rolling updates, rollbacks and strategies
Goal: Control exactly how a Deployment replaces its pods, and recover from a bad rollout in under a minute.

### Learn (20 min)
- Changing anything in a Deployment's pod template (image, env, labels, resources) creates a new ReplicaSet. Changing `replicas` does not; it only scales the current one.
- `RollingUpdate` replaces pods gradually. `maxSurge` is how many extra pods may exist during the update, `maxUnavailable` how many may be missing. With 4 replicas, `maxSurge: 1` and `maxUnavailable: 0` means never fewer than 4 ready pods.
- `Recreate` kills every old pod before starting new ones. Use it when two versions must never run together, such as a database on one volume.
- `progressDeadlineSeconds` (default 600) marks a stuck rollout as failed. It doesn't roll back by itself: you do that with `kubectl rollout undo`.
- `kubectl rollout history` lists revisions. The `kubernetes.io/change-cause` annotation fills in the CHANGE-CAUSE column so you know what each one was.
- **How to learn this:**
  - **Anchor:** Only a pod template change makes a new ReplicaSet; `maxSurge` and `maxUnavailable` set the pace ([rolling update](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#rolling-update-deployment)).
  - **Break it:** Roll out a bad image with `progressDeadlineSeconds: 30` and watch the status. Then use `rollout undo` and time how long recovery takes.
  - **Recall:** With 4 replicas, `maxSurge: 1` and `maxUnavailable: 0`, state the most and fewest ready pods during an update.
  - **Log in `notes/mistakes.md`:** The rollout status message you saw and the field that explained it.
  - **Next:** Day 2 changes the template in a different way, through config.
- **Tutorial (optional):** [Performing a Rolling Update](https://kubernetes.io/docs/tutorials/kubernetes-basics/update/update-intro/). Go to: Roll back an update. Why: a guided update and rollback run on a fresh cluster, to compare with the strategies you tune. About 10 min.

### Do
1. Start the week's branch and a working folder:
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-02/week-03-workloads
   mkdir -p phase-02-cka-core/week-03 && cd phase-02-cka-core/week-03
   kubectl create namespace wl
   kubectl config set-context --current --namespace=wl
   ```
2. Write `rollout.yaml`: a Deployment `shop` with 4 replicas of `nginx:1.27`, strategy `RollingUpdate` with `maxSurge: 1` and `maxUnavailable: 0`, `progressDeadlineSeconds: 60`, `minReadySeconds: 5`, and a readiness probe on `/`. Apply it.
3. Roll out a new version, record why, and watch the ReplicaSets trade pods:
   ```bash
   kubectl set image deploy/shop nginx=nginx:1.28
   kubectl annotate deploy/shop kubernetes.io/change-cause="upgrade to 1.28" --overwrite
   kubectl get rs -w        # Ctrl+C when the old ReplicaSet reaches 0
   kubectl rollout history deploy/shop
   ```
4. Break it on purpose: set the image to `nginx:1.99-nope`. Watch `kubectl rollout status deploy/shop` give up after 60 seconds, and confirm that all 4 old pods kept serving because `maxUnavailable` is 0.
5. Recover, then go back to a specific revision:
   ```bash
   kubectl rollout undo deploy/shop
   kubectl rollout history deploy/shop
   kubectl rollout undo deploy/shop --to-revision=1
   kubectl get deploy shop -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'
   ```
6. Batch several changes into one rollout with pause and resume:
   ```bash
   kubectl rollout pause deploy/shop
   kubectl set image deploy/shop nginx=nginx:1.28
   kubectl set env deploy/shop MODE=batch
   kubectl rollout resume deploy/shop
   kubectl rollout history deploy/shop    # one new revision, not two
   ```
7. Switch the strategy to `Recreate` with `kubectl edit`, change the image again, and watch every pod terminate before any new one starts. (You must remove the `rollingUpdate` block when you change the type.)
8. Commit: `git add . && git commit -m "feat: rollout strategies lab"`.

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
- Which of these create a new ReplicaSet: scaling to 6 replicas, adding an env var, changing a label in the pod template?
- With 10 replicas, `maxSurge: 25%` and `maxUnavailable: 25%`, what is the most and fewest pods you can see during a rollout?
- Does a failed rollout roll itself back?

Docs: deploy rs rollout

## Day 2: ConfigMaps and Secrets every way
Goal: Inject configuration as environment variables and as files, know which ones update live, and see how thin Secret protection is.

### Learn (20 min)
- `env.valueFrom` pulls one key; `envFrom` imports every key in a ConfigMap or Secret as variables. Environment variables are read once at container start, so changes need a restart.
- Mounted as a volume, each key becomes a file. The kubelet refreshes mounted files after a change (within about a minute), unless you used `subPath`, which never updates.
- Secrets are base64-encoded, not encrypted. Anyone who can read the Secret object, or exec into the pod, can read the value. RBAC on Secrets and encryption at rest are what actually protect them.
- `immutable: true` stops changes to a ConfigMap or Secret, protects you from accidental edits, and reduces load on the API server. To change one, you create a new one.
- Secret types matter: `Opaque` for general data, `kubernetes.io/tls` for a certificate and key, `kubernetes.io/dockerconfigjson` for registry credentials.
- **How to learn this:**
  - **Anchor:** Environment variables are read once at start; mounted files refresh; `subPath` never refreshes ([ConfigMaps and Pods](https://kubernetes.io/docs/concepts/configuration/configmap/#configmaps-and-pods)).
  - **Break it:** Edit one ConfigMap consumed three ways (env, volume, `subPath`) and watch which pods see the change and when.
  - **Recall:** Say which of the three update live, then write an `envFrom` and a volume mount from memory.
  - **Log in `notes/mistakes.md`:** Each place you expected a live update and did not get one.
  - **Next:** Day 3 caps what these pods may consume.
- **Tutorial (optional):** [Configure a Pod to Use a ConfigMap](https://kubernetes.io/docs/tasks/configure-pod-container/configure-pod-configmap/). Go to: Define container environment variables using ConfigMap data, then Add ConfigMap data to a Volume. Why: many small examples of each way to consume a ConfigMap. About 20 min.

### Do
1. Create config three ways and compare the objects:
   ```bash
   kubectl create configmap app-cfg --from-literal=MODE=lab --from-literal=LOG_LEVEL=debug
   printf 'listen 8080;\nworkers 2;\n' > app.conf
   kubectl create configmap app-file --from-file=app.conf
   kubectl create secret generic app-sec --from-literal=DB_PASSWORD=s3cret --from-literal=API_TOKEN=abc123
   kubectl get cm app-cfg app-file -o yaml
   ```
2. Write `config-pod.yaml`: a pod `cfg` (image `busybox:stable`, command `sleep 3600`) that gets `MODE` with `valueFrom.configMapKeyRef`, imports all of `app-sec` with `envFrom`, mounts `app-file` at `/etc/app`, and mounts `app-cfg` key `LOG_LEVEL` alone at `/etc/level` using `subPath`.
3. Apply it and look from inside:
   ```bash
   kubectl exec cfg -- env | grep -E 'MODE|DB_|API_'
   kubectl exec cfg -- cat /etc/app/app.conf /etc/level
   ```
4. Change both ConfigMaps with `kubectl edit`. After about a minute, check again: `/etc/app/app.conf` changes, `/etc/level` (subPath) and the env vars do not. Note it in `notes/week-03.md`.
5. Decode a Secret the way an attacker would, to see why RBAC matters:
   ```bash
   kubectl get secret app-sec -o jsonpath='{.data.DB_PASSWORD}' | base64 -d; echo
   ```
6. Make a TLS Secret and an immutable ConfigMap:
   ```bash
   openssl req -x509 -nodes -newkey rsa:2048 -days 30 -subj "/CN=web.lab.test" -keyout tls.key -out tls.crt
   kubectl create secret tls web-tls --cert=tls.crt --key=tls.key
   kubectl create configmap frozen --from-literal=A=1 --dry-run=client -o yaml | \
     sed '/^data:/i immutable: true' | kubectl apply -f -
   kubectl patch cm frozen -p '{"data":{"A":"2"}}'     # refused
   rm tls.key tls.crt
   ```
7. Break it on purpose: reference a ConfigMap key that doesn't exist (`configMapKeyRef.key: NOPE`) in a new pod. Find the `CreateContainerConfigError` status and the event that names the missing key. Then add `optional: true` and see the pod start.
8. Commit the pod manifest (not the Secret): `git add config-pod.yaml && git commit -m "feat: configmap and secret injection lab"`.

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
- You changed a ConfigMap and the app didn't notice. Name three possible reasons.
- What does base64 protect against, and what doesn't it protect against?
- How do you change the value in an immutable ConfigMap?

Docs: cm sec cfgpod secenv

## Day 3: Requests, limits, QoS and quotas
Goal: Predict how a pod will be scheduled, throttled or killed from its resources, and set namespace-wide guard rails.

### Learn (25 min)
- Requests are what the scheduler reserves on a node. Limits are what the kernel enforces: exceeding a CPU limit throttles the container, exceeding a memory limit gets it OOM-killed.
- Quality of Service classes follow from the numbers. Guaranteed: every container has requests equal to limits for CPU and memory. Burstable: some requests or limits set. BestEffort: none at all. Under memory pressure the kubelet evicts BestEffort first, Guaranteed last.
- A LimitRange sets default requests and limits, plus minimums and maximums, for containers in a namespace. It is applied when a pod is created, not to pods already running.
- A ResourceQuota caps the namespace total: CPU, memory, number of pods, Services, PVCs and more. Once a quota covers CPU or memory, every new pod must state requests (or get them from a LimitRange), or it is rejected.
- **How to learn this:**
  - **Anchor:** Requests drive scheduling and QoS; limits drive throttling and OOM kills; quotas cap the namespace ([QoS classes](https://kubernetes.io/docs/concepts/workloads/pods/pod-qos/#quality-of-service-classes)).
  - **Break it:** Over-allocate memory to get an OOM kill, then fill a quota and read the ReplicaSet events, not the pod list.
  - **Recall:** Classify three pod specs as Guaranteed, Burstable or BestEffort without notes.
  - **Log in `notes/mistakes.md`:** Which object rejected you (LimitRange, quota or scheduler) and the message text.
  - **Next:** Day 4's autoscaler divides usage by the requests you just learned to set.
- **Tutorial (optional):** [Configure Quality of Service for Pods](https://kubernetes.io/docs/tasks/configure-pod-container/quality-service-pod/). Go to: Create a Pod that gets assigned a QoS class of Guaranteed, then the Burstable and BestEffort sections. Why: step-by-step pods for each QoS class, with the resulting class read back. About 15 min.

### Do
1. Create three pods that differ only in resources, and read their QoS class:
   ```bash
   kubectl run be --image=nginx:stable
   kubectl run bu --image=nginx:stable --dry-run=client -o yaml > bu.yaml
   kubectl run gu --image=nginx:stable --dry-run=client -o yaml > gu.yaml
   # edit bu.yaml: requests cpu 50m, memory 64Mi only
   # edit gu.yaml: requests and limits both cpu 100m, memory 128Mi
   kubectl apply -f bu.yaml -f gu.yaml
   kubectl get pod be bu gu -o custom-columns=NAME:.metadata.name,QOS:.status.qosClass
   ```
2. See what the node has left to give: `kubectl describe node | sed -n '/Allocated resources/,/Events/p'`.
3. Watch CPU throttling: run a pod with a CPU limit of `100m` that burns CPU (`busybox`, command `sh -c 'while :; do :; done'`), then compare `kubectl top pod` with the limit.
4. Create a namespace with guard rails. Write `limits.yaml` with a LimitRange (default request `100m`/`64Mi`, default limit `200m`/`128Mi`, max `1` CPU and `512Mi` per container) and a ResourceQuota (`requests.cpu: "1"`, `requests.memory: 1Gi`, `limits.memory: 2Gi`, `pods: "5"`):
   ```bash
   kubectl create namespace capped
   kubectl apply -n capped -f limits.yaml
   kubectl -n capped run p1 --image=nginx:stable
   kubectl -n capped get pod p1 -o jsonpath='{.spec.containers[0].resources}{"\n"}'
   kubectl describe quota -n capped
   ```
5. Break it on purpose: scale past the quota with `kubectl -n capped create deploy many --image=nginx:stable --replicas=8`. Only some pods appear. Find the reason in `kubectl -n capped describe rs`, not in the pod list.
6. Ask for a container bigger than the LimitRange max (`cpu: 2`) and read the rejection message.
7. Add one break/fix scenario to `drills/` (see the format below), then commit: `git add . ../../drills && git commit -m "feat: QoS, LimitRange and ResourceQuota lab"`.
   ```markdown drills/breakfix/01-quota.md
   # Task (5 min)
   Namespace capped: a Deployment "many" wants 8 replicas but only some run.
   Find why and make all 8 run without deleting the quota.
   # Check
   kubectl -n capped get deploy many shows 8/8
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
:::

### Check yourself
- A container uses more memory than its limit. What happens, and where do you see it?
- Which QoS class does a pod get if it sets only limits? (Try it: Kubernetes copies limits into requests when requests are missing.)
- Why do pods blocked by a quota not show up as Pending pods?

Docs: res qos lr quota

## Day 4: The Horizontal Pod Autoscaler
Goal: Scale a Deployment automatically on CPU, watch it scale up under load and back down afterwards.

### Learn (20 min)
- The HPA controller checks metrics every 15 seconds and computes `desired = ceil(current replicas × current usage ÷ target)`. Usage is a percentage of the pod's request, so a pod with no CPU request can't be autoscaled on CPU utilisation.
- Metrics come from metrics-server, which K3s includes. `kubectl top` uses the same source, so if `kubectl top pod` works, the HPA can see your pods.
- `autoscaling/v2` supports several metrics and a `behavior` block. Scale-down is deliberately slow (a 300-second stabilisation window by default) to avoid flapping.
- An HPA owns the replica count. If you also set `replicas` in a manifest you re-apply, you fight the HPA; leave `replicas` out of manifests for autoscaled workloads.
- **How to learn this:**
  - **Anchor:** Desired replicas are `ceil(current × usage ÷ target)`, with usage measured against requests ([algorithm](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/#algorithm-details)).
  - **Break it:** Remove the CPU request and read the `<unknown>` target. Add it back, generate load and watch scale-up then the slow scale-down.
  - **Recall:** Compute the replica count for 2 pods at 90% against a 50% target, then check it (4).
  - **Log in `notes/mistakes.md`:** Why the HPA showed `<unknown>` and how long scale-down actually took.
  - **Next:** Day 5 covers work that finishes, rather than work that scales.
- **Tutorial (optional):** [HorizontalPodAutoscaler Walkthrough](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale-walkthrough/). Go to: Run and expose php-apache server, then Create the HorizontalPodAutoscaler and Increase the load. Why: the official load-generator walk-through, which gives a different workload to scale. About 25 min.

### Do
1. Deploy the sample app from the Kubernetes walkthrough, with a CPU request:
   ```bash
   kubectl create deployment php-apache --image=registry.k8s.io/hpa-example --port=80
   kubectl set resources deploy/php-apache --requests=cpu=200m --limits=cpu=500m
   kubectl expose deploy php-apache --port=80
   kubectl top pod
   ```
2. Create the HPA imperatively first, look at it, then delete it:
   ```bash
   kubectl autoscale deployment php-apache --cpu-percent=50 --min=1 --max=6
   kubectl get hpa php-apache -o yaml | less
   kubectl delete hpa php-apache
   ```
3. Write `hpa.yaml` yourself with `autoscaling/v2`: target the Deployment, min 1, max 6, average CPU utilisation 50%, and a `behavior.scaleDown.stabilizationWindowSeconds` of 60 so you don't wait five minutes. Apply it.
4. Generate load in a second terminal and watch it scale:
   ```bash
   kubectl run load --rm -it --image=busybox:stable --restart=Never -- \
     /bin/sh -c "while sleep 0.01; do wget -q -O- http://php-apache; done"
   # first terminal:
   kubectl get hpa php-apache -w
   ```
5. Stop the load with Ctrl+C and watch replicas fall back to 1 after the stabilisation window.
6. Break it on purpose: remove the CPU request (`kubectl set resources deploy/php-apache --requests=cpu=0`) or deploy a copy without one, and read `kubectl describe hpa` until you find the message about missing requests. Put the request back.
7. Commit: `git add hpa.yaml && git commit -m "feat: autoscaling/v2 HPA lab"`.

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
- Two pods each request 200m and use 300m. The target is 50%. How many replicas does the HPA want?
- Why does an HPA on a pod without CPU requests show `<unknown>`?
- What goes wrong if your GitOps manifest says `replicas: 2` and an HPA is attached?

Docs: hpa hpawalk res

## Day 5: Jobs, CronJobs, init and sidecar containers
Goal: Run work to completion, on a schedule, and in the right order inside a pod.

### Learn (20 min)
- A Job runs pods until a number of them succeed. `completions` is how many successes you need, `parallelism` how many run at once, `backoffLimit` how many failures are tolerated, and `activeDeadlineSeconds` a hard time limit for the whole Job.
- Job pods use `restartPolicy: Never` (a failed pod is replaced by a new pod) or `OnFailure` (the container restarts in place). `Always` is not allowed.
- A CronJob creates a Job on a cron schedule. `concurrencyPolicy` decides what happens if the previous run is still going (`Allow`, `Forbid`, `Replace`); history limits control how many finished Jobs are kept.
- Init containers run one after another to completion before the app containers start: good for waiting on a dependency or preparing files. A native sidecar is an init container with `restartPolicy: Always`: it starts first and keeps running beside the app, which is how log shippers and proxies are written now.
- **How to learn this:**
  - **Anchor:** A Job runs to completion, a CronJob makes Jobs on a schedule, init containers run in order, and a sidecar is an init container with `restartPolicy: Always`.
  - **Break it:** Set `backoffLimit: 2` with a failing command and watch the retries. Set a CronJob to `Forbid` with a slow job and watch it skip runs.
  - **Recall:** Say which `restartPolicy` values a Job allows (`Never`, `OnFailure`) and what `completions` and `parallelism` do.
  - **Log in `notes/mistakes.md`:** Which field stopped or retried the job when you did not expect it.
  - **Next:** Day 6 packages everything so far with Helm and Kustomize.
- **Tutorial (optional):** [Running Automated Tasks with a CronJob](https://kubernetes.io/docs/tasks/job/automated-tasks-with-cron-jobs/). Go to: Creating a CronJob. Why: a short guided CronJob run to watch the schedule fire on a fresh cluster. About 10 min.

### Do
1. A parallel Job: generate it, then add `completions: 6`, `parallelism: 2` and `backoffLimit: 2`:
   ```bash
   kubectl create job pi --image=perl:5.34 $do -- perl -Mbignum=bpi -wle 'print bpi(500)' > job.yaml
   vim job.yaml
   kubectl apply -f job.yaml
   kubectl get pods -l job-name=pi -w
   kubectl logs job/pi | head -c 80; echo
   ```
2. Break it on purpose: a Job whose command is `sh -c 'exit 1'` with `backoffLimit: 2`. Watch the retries, then read the `BackoffLimitExceeded` condition with `kubectl describe job`.
3. A CronJob every minute that keeps only two successful Jobs and never overlaps:
   ```bash
   kubectl create cronjob tick --image=busybox:stable --schedule="*/1 * * * *" $do -- date > cron.yaml
   # add concurrencyPolicy: Forbid and successfulJobsHistoryLimit: 2 under spec
   kubectl apply -f cron.yaml
   kubectl get cronjob,job -w
   kubectl create job tick-now --from=cronjob/tick     # run it once by hand
   ```
4. Write `init-sidecar.yaml`: a pod with an init container that writes `ready` to a shared `emptyDir`, a native sidecar (an init container with `restartPolicy: Always`) that tails a log file, and an app container that appends a line to that log every 5 seconds. Apply it and watch the startup order with `kubectl get pod -w`.
5. Check each part:
   ```bash
   kubectl logs pod/order -c prep
   kubectl logs pod/order -c logger -f
   kubectl get pod order -o jsonpath='{.status.initContainerStatuses[*].name}{"\n"}'
   ```
6. Break it: make the first init container `sleep 3600`. The pod sits at `Init:0/2` forever. That's what a waiting-for-a-dependency init container looks like in an exam.
7. Delete the CronJob so it stops creating Jobs, then commit: `git add . && git commit -m "feat: jobs, cronjobs, init and sidecar containers"`.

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
- A Job needs 10 completions with 3 at a time. Which two fields do you set?
- What does `concurrencyPolicy: Replace` do when a run is still going?
- Why is a native sidecar declared under `initContainers`?

Docs: job cron init sidecar

## Day 6 (weekend): Helm and Kustomize for real, then review
Goal: Package your own app as a small Helm chart, layer Kustomize patches on an upstream app, and finish the week with a timed review. Allow about 3 hours.

### Learn (25 min)
- A chart is a folder: `Chart.yaml` (name, version, appVersion), `values.yaml` (defaults), and `templates/` (Go templates that read `.Values`, `.Release` and `.Chart`). `helm create` gives you a working skeleton.
- Use Helm when you install other people's software or need real templating logic. Use Kustomize when you own plain YAML and only need per-environment differences. You can combine them: `helm template` output can become a Kustomize resource.
- Kustomize patches come in two forms: a strategic merge patch (a partial object that is merged in) and a JSON 6902 patch (a list of `op`/`path`/`value` operations). Strategic merge is easier to read; JSON patch is precise for lists.
- For the exam, know `helm install`, `upgrade`, `rollback`, `list`, `uninstall`, `--set`, `-f values.yaml`, `-n` with `--create-namespace`, and `kubectl apply -k`.
- **How to learn this:**
  - **Anchor:** Use Helm to install other people's software or when you need logic; use Kustomize to vary plain YAML you own.
  - **Break it:** Break a chart value and read the `helm template` error. Point a Kustomize patch at the wrong target name and read what it says.
  - **Recall:** List the Helm commands from memory, including `--set`, `-f`, `-n` and `--create-namespace`, plus `kubectl apply -k`.
  - **Log in `notes/mistakes.md`:** Each template or patch error and the line that caused it.
  - **Next:** Week 4 moves from what a pod needs to where it lands.
- **Tutorial (optional):** [Using Helm](https://helm.sh/docs/intro/using_helm/). Go to: 'helm upgrade' and 'helm rollback': Upgrading a Release, and Recovering on Failure. Why: the official explanation of upgrade and rollback beyond the day's chart exercises. About 15 min.

### Do
1. Create a chart and strip it down to understand it:
   ```bash
   cd ~/k8s-lab/phase-02-cka-core/week-03
   helm create hello
   tree hello
   helm template demo ./hello | less
   helm lint ./hello
   ```
2. Change `values.yaml` so the chart runs `nginx:stable` with 2 replicas, and add a value `message` that ends up as an env var `MESSAGE` in `templates/deployment.yaml` (`value: {{ .Values.message | quote }}`). Render and install it:
   ```bash
   helm install hello ./hello -n charts --create-namespace --set message="first"
   helm upgrade hello ./hello -n charts --set message="second"
   kubectl -n charts exec deploy/hello -- printenv MESSAGE
   helm rollback hello 1 -n charts
   helm list -A
   ```
3. Break it on purpose: put a template error in `deployment.yaml` (for example `{{ .Values.missing.field }}`) and run `helm template`. Read the error, fix it, and run `helm lint` again.
4. Overlay an upstream manifest with Kustomize. Create `apps/shop/base` from today's `rollout.yaml` and add an overlay `apps/shop/overlays/lab-k3s` with a strategic merge patch that sets resources and an `images:` entry that changes the tag:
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
5. Preview and apply it: `kubectl kustomize apps/shop/overlays/lab-k3s` then `kubectl apply -k apps/shop/overlays/lab-k3s`.
6. Timed review (45 minutes, docs only). Do each in a fresh namespace `review`, and verify each one:
   - Create a Deployment `api` with `nginx:1.27`, 3 replicas, `maxUnavailable: 0`, then update it to `nginx:1.28` and roll back. (6 min)
   - Create a ConfigMap from two literals and mount it as files at `/config` in a pod. (5 min)
   - Give the namespace a LimitRange with default memory limit `256Mi` and prove a new pod gets it. (5 min)
   - Create an HPA for `api`: 2 to 5 replicas at 60% CPU. (4 min)
   - Create a CronJob that runs `date` every 10 minutes and never overlaps. (4 min)
7. Write `notes/week-03.md` (what you learned, your review times, mistakes), commit, push, open a pull request, write what you learned in the description, and merge it:
   ```bash
   cd ~/k8s-lab
   git add . && git commit -m "notes: week 3 workloads" && git push -u origin phase-02/week-03-workloads
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Stuck? Reference solution for the review tasks
```bash
k create ns review; k config set-context --current --namespace=review
k create deploy api --image=nginx:1.27 --replicas=3 $do > api.yaml
# add under spec: strategy: {type: RollingUpdate, rollingUpdate: {maxUnavailable: 0}}
k apply -f api.yaml && k set image deploy/api nginx=nginx:1.28 && k rollout undo deploy/api
k create cm conf --from-literal=a=1 --from-literal=b=2
k run c --image=busybox:stable $do -- sleep 3600 > c.yaml
# add volumes: [{name: conf, configMap: {name: conf}}] and
# volumeMounts: [{name: conf, mountPath: /config}] then apply and: k exec c -- ls /config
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
# add concurrencyPolicy: Forbid under spec, then: k apply -f d.yaml
```
:::

### Check yourself
- When would you pick Helm over Kustomize for something you wrote yourself?
- What's the difference between a strategic merge patch and a JSON 6902 patch?
- Which review task took longest, and what would make it faster next time?

Docs: helmcharts helm kust kustref
