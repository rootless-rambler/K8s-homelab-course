---
phase: 2
name: CKA core
weeks: Weeks 3 to 7
span: 5
cluster: lab-k3s
title: Workloads, scheduling, networking and storage from memory
art: p2
cka: no
links: cur kdocs qref
---
Master workloads, scheduling, networking and storage until you can do them from memory, at speed. These domains are worth 45% of the exam.

## Intro
The exam was updated in February 2025 to add Helm, Kustomize, operators, extension interfaces (CNI, CSI, CRI) and Gateway API; the five weights stayed the same. Check the current curriculum PDF in the CNCF curriculum repo before you start, because quarterly updates follow Kubernetes releases.

## Concepts: What you need to understand

### Rolling updates and rollbacks
Changing a Deployment's Pod template makes a new ReplicaSet, and Pods are moved over a few at a time, limited by `maxSurge` (how many extras may exist) and `maxUnavailable` (how many may be missing). It is like swapping the cooks one at a time so the shop never closes. `kubectl rollout undo` scales the previous ReplicaSet back up.

**Taught in:** [Week 3, Day 1](#week-3)

Docs: deploy

### Requests, limits and the HPA
A *request* is the amount a Pod reserves, and the scheduler uses it to pick a node, like booking a table. A *limit* is a hard ceiling: go over on memory and the container is OOM-killed. The HPA adds or removes replicas based on use compared with the request, like a thermostat, so it needs metrics-server, which K3s includes.

**Taught in:** [Week 3, Day 3](#week-3), [Week 3, Day 4](#week-3)

Docs: res hpa

### How the scheduler decides
A new Pod has no home, and the scheduler first filters out nodes that cannot take it (not enough resources, wrong `nodeSelector`, affinity rules, taints) and then scores the rest to pick the best. A taint on a node is a "keep out" sign; only Pods with a matching toleration may land there. If a Pod stays Pending, the events in `kubectl describe` say which filter failed.

**Taught in:** [Week 4, Day 1](#week-4), [Week 4, Day 2](#week-4), [Week 4, Day 3](#week-4)

Docs: assign taint sched

### DaemonSets and static pods
A DaemonSet runs exactly one Pod on every eligible node, like a security guard on each floor; log agents use it. A static pod is different: it is a manifest file on a node's disk and the kubelet runs it directly, with no controller involved. That is how kubeadm starts the control plane before the cluster even exists.

**Taught in:** [Week 4, Day 4](#week-4)

Docs: ds static

### Services, DNS, Ingress, Gateway API
ClusterIP is reachable only inside the cluster, NodePort opens a port on every node, and LoadBalancer asks for an external IP. CoreDNS is the cluster's phone book that turns Service names into IPs. The Gateway API splits Ingress into GatewayClass, Gateway and HTTPRoute, so a platform team can own the entry point while app teams own their routes.

**Taught in:** [Week 5, Day 1](#week-5), [Week 5, Day 2](#week-5), [Week 5, Day 3](#week-5), [Week 5, Day 4](#week-5)

Docs: svc dns gw

### NetworkPolicy is additive
Pods accept all traffic until a policy selects them. After that, only what some policy allows gets in, like a visitor list on an office door. Policies never say "deny"; they only add allowed entries. If you block egress you also block DNS, so allow port 53 to kube-dns.

**Taught in:** [Week 5, Day 5](#week-5)

Docs: np

### PVs, PVCs and StorageClasses
Access modes say who may mount a volume: RWO (one node), ROX (read-only on many), RWX (read-write on many) and RWOP (one Pod). The reclaim policy decides the volume's fate when its claim is deleted: `Delete` removes it, `Retain` keeps it. Growing a volume needs `allowVolumeExpansion: true`, which `local-path` does not support.

**Taught in:** [Week 6, Day 2](#week-6), [Week 6, Day 3](#week-6), [Week 6, Day 4](#week-6)

Docs: pv sc

## Checklist: Every week
- ev1: Do the labs on lab-k3s and commit the manifests
- ev2: Practise with only the kubernetes.io docs open, as in the exam
- ev3: Add one break/fix scenario to drills/ and fix it a week later without notes

## Commands: Commands and manifests

```bash Workloads
k set image deploy/web nginx=nginx:1.28
k rollout status deploy/web
k rollout history deploy/web
k rollout undo deploy/web --to-revision=1
k set resources deploy/web --requests=cpu=100m,memory=128Mi --limits=memory=256Mi
k autoscale deploy web --min=2 --max=6 --cpu-percent=70
k create job once --image=busybox:1.36 -- date
k create cronjob tick --image=busybox:1.36 --schedule="*/5 * * * *" -- date
```

```bash Taints and node labels
k label node worker1 disktype=ssd
k taint nodes worker1 dedicated=db:NoSchedule
k taint nodes worker1 dedicated=db:NoSchedule-   # trailing dash removes it
```

Then in the Pod spec:

```yaml nodeSelector and toleration
nodeSelector:
  disktype: ssd
tolerations:
  - key: dedicated
    operator: Equal
    value: db
    effect: NoSchedule
```

```yaml Deny everything, then open one path
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: default-deny-ingress, namespace: shop}
spec:
  podSelector: {}          # every Pod in the namespace
  policyTypes: [Ingress]   # no ingress rules = nothing allowed in
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: web-to-db, namespace: shop}
spec:
  podSelector: {matchLabels: {app: db}}
  policyTypes: [Ingress]
  ingress:
    - from:
        - podSelector: {matchLabels: {app: web}}
      ports:
        - {protocol: TCP, port: 5432}
```

Test from throwaway pods:

```bash Test the policy
k -n shop run t1 --rm -it --image=busybox:1.36 --restart=Never -l app=web -- nc -z -w 2 db 5432 && echo open
k -n shop run t2 --rm -it --image=busybox:1.36 --restart=Never -- nc -z -w 2 db 5432 || echo blocked
```

```yaml A claim and a Pod that mounts it
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: data}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: local-path
  resources: {requests: {storage: 1Gi}}
---
apiVersion: v1
kind: Pod
metadata: {name: writer}
spec:
  containers:
    - name: app
      image: busybox:1.36
      command: [sh, -c, "date >> /data/log; sleep 3600"]
      volumeMounts: [{name: data, mountPath: /data}]
  volumes:
    - name: data
      persistentVolumeClaim: {claimName: data}
```

```text A drill file for drills/
# drills/networking/03-deny-all.md
Task (6 min): In namespace shop, block all ingress to every pod,
then allow only pods labelled app=web to reach app=db on TCP 5432.
Context: kubectl config use-context lab-k3s
Check: a pod labelled app=web connects; an unlabelled pod times out.
Solution: drills/solutions/networking/03-deny-all.yaml
```

## Gate: Timed tasks, no notes
Complete a mixed set of tasks from these domains using only `kubectl` and the official docs, and finish each one inside the time you gave it.

## Quiz: Check yourself
1. Which CKA domain carries the most weight?
   - [x] Troubleshooting, 30%
   - [ ] Cluster architecture, 25%
   - [ ] Services and networking, 20%
   - [ ] Workloads and scheduling, 15%
   Why: That is why troubleshooting is practised in every phase, not just one.
2. A Pod is Pending with "3 node(s) had untolerated taint". What fixes it?
   - [x] Add a matching toleration, or remove the taint
   - [ ] Raise the memory limit
   - [ ] Delete the Service
   - [ ] Restart CoreDNS
   Why: Taints filter nodes out at scheduling time; a matching toleration lets the Pod pass.
3. A NetworkPolicy has podSelector: {} and policyTypes: [Ingress] with no rules. Effect?
   - [x] All ingress to every Pod in the namespace is denied
   - [ ] Nothing: an empty policy does nothing
   - [ ] All egress is denied
   - [ ] Only DNS is blocked
   Why: It selects every Pod and allows nothing in. Other policies can then open specific paths.
4. On K3s a new PVC stays Pending. Most likely?
   - [x] local-path waits for a Pod to use the claim before binding
   - [ ] The cluster has no storage at all
   - [ ] The PVC needs a NodePort
   - [ ] etcd is down
   Why: local-path uses WaitForFirstConsumer binding, so the volume is created on whichever node the Pod lands on.
