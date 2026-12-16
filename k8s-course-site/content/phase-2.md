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
Changing a Deployment's Pod template creates a new ReplicaSet and shifts Pods over within `maxSurge` and `maxUnavailable`. `kubectl rollout undo` scales the previous ReplicaSet back up.

- **How to learn this:** Anchor on the ReplicaSet swap. Roll out a bad image, undo it, and say from memory how `maxSurge` and `maxUnavailable` shape the pace.

Docs: deploy

### Requests, limits and the HPA
The scheduler places Pods by *requests*; *limits* cap usage (exceed memory and the container is OOM-killed). The HPA scales replicas on observed use against requests, so it needs metrics-server, which K3s includes.

- **How to learn this:** Anchor on requests for placement and limits for enforcement. Cause an OOM kill and an HPA `<unknown>` by removing the request; compute a desired replica count by hand.

Docs: res hpa

### How the scheduler decides
It filters nodes (resources, `nodeSelector`, affinity, taints) then scores the survivors. A taint repels Pods; only Pods with a matching toleration may land there. A Pending Pod's events in `kubectl describe` say which filter failed.

- **How to learn this:** Anchor on filter then score. Make a pod Pending three ways and read each event; name the filters without notes.

Docs: assign taint sched

### DaemonSets and static pods
A DaemonSet runs one Pod per eligible node, like a log agent. A static pod is a manifest the kubelet runs straight from disk, which is how kubeadm runs the control plane.

- **How to learn this:** Anchor on who owns the pod: a controller or the kubelet. Delete each kind and see what returns; recall both manifest folders.

Docs: ds static

### Services, DNS, Ingress, Gateway API
ClusterIP is internal, NodePort opens a port on every node, LoadBalancer asks for an external IP. CoreDNS resolves Service names. Gateway API splits Ingress into GatewayClass, Gateway and HTTPRoute so platform and app teams own separate parts.

- **How to learn this:** Anchor on the request path. Break one hop at a time and test from the inside out; name each hop in order without notes.

Docs: svc dns gw

### NetworkPolicy is additive
Pods accept all traffic until a policy selects them; then only what some policy allows gets in. Policies never deny explicitly, they only allow. Deny egress and DNS breaks too, so allow port 53 to kube-dns.

- **How to learn this:** Anchor on allow-only. Apply default-deny, then egress deny, and see DNS fail; write both policies from memory.

Docs: np

### PVs, PVCs and StorageClasses
Access modes are RWO (one node), ROX, RWX (many nodes) and RWOP (one Pod). Reclaim policy `Delete` removes the volume with its claim; `Retain` keeps it. Expansion needs `allowVolumeExpansion: true`, which `local-path` does not support.

- **How to learn this:** Anchor on binding and lifecycle. Delete a claim under `Retain` and `Delete`, and try expanding on `local-path`; recall the four access modes.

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

```bash Taints, tolerations and nodeSelector
k label node worker1 disktype=ssd
k taint nodes worker1 dedicated=db:NoSchedule
k taint nodes worker1 dedicated=db:NoSchedule-   # trailing dash removes it

# in the Pod spec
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

# test from throwaway pods
k -n shop run t1 --rm -it --image=busybox:1.36 -l app=web -- nc -z -w 2 db 5432 && echo open
k -n shop run t2 --rm -it --image=busybox:1.36 -- nc -z -w 2 db 5432 || echo blocked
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

```bash A drill file for drills/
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
