---
phase: 1
name: Foundations
weeks: Weeks 1 to 2
span: 2
cluster: lab-k3s
title: Get comfortable with the basic objects and their tools
art: p1
cka: no
links: kdocs k3s w1 labdoc
---
Get comfortable with the basic objects and the tools around them, and put your work under version control from the first session: the `k8s-lab` repo is created on week 1 day 0.

## Concepts: What you need to understand

### Everything is desired state
You write down what you want in a YAML file, and `kubectl apply` hands it to the API server, which saves it (in SQLite on K3s, etcd on kubeadm). Controllers are small programs that loop forever, compare what you asked for with what really exists, and fix any gap. It is like a thermostat: you set 20 degrees, and the heating switches on and off by itself to hold it.

**Taught in:** [Week 1, Day 3](#week-1)

Docs: objs comp

### Pods, ReplicaSets, Deployments
A Pod is one or more containers that share a network address and storage, and it is disposable: if it dies, it is not repaired, it is replaced. A Deployment is the manager: it owns a ReplicaSet, which keeps N identical Pods running, and it swaps in new ones when you change the recipe. Think of a shop manager who always keeps three cooks on shift and hires replacements.

**Taught in:** [Week 1, Day 2](#week-1), [Week 1, Day 3](#week-1)

Docs: pods rs deploy

### Services and Ingress
Pods come and go and their addresses change, so a Service gives them one stable virtual IP and DNS name (`web.shop.svc.cluster.local`) that forwards to whichever Pods match its label selector. Ingress sits in front like a receptionist who reads the web address and path and sends each visitor to the right Service; K3s ships Traefik as that receptionist.

**Taught in:** [Week 1, Day 4](#week-1)

Docs: svc ing k3snet

### Config and probes
ConfigMaps and Secrets keep settings out of the container image and hand them in as environment variables or files. Probes are health questions Kubernetes asks your app. A failing *liveness* probe restarts the container; a failing *readiness* probe quietly takes the Pod out of the Service so it gets no traffic; a *startup* probe gives slow apps time to boot before the other two begin.

**Taught in:** [Week 1, Day 5](#week-1)

Docs: cm sec probes

### Storage
A container's own disk is wiped when it is replaced, so lasting data needs a separate disk. A PersistentVolumeClaim is a rental request ("I need 1 GiB"), and a StorageClass is the company that provisions a PersistentVolume to fit it. On K3s the default class is `local-path`, which simply uses a directory on the node.

**Taught in:** [Week 1, Day 6](#week-1)

Docs: pv k3sst

### Helm and Kustomize
Both tools solve "one app, many settings". Helm installs a templated chart, filling in blanks from a values file, and remembers each release so you can roll back. Kustomize keeps plain YAML as a base and layers small patches (overlays) on top for each environment, and is built into `kubectl apply -k`. Both are in the CKA scope.

**Taught in:** [Week 2, Day 5](#week-2), [Week 2, Day 6](#week-2)

Docs: helm kust

## Commands: Commands and manifests

```bash kubectl at speed
alias k=kubectl
source <(kubectl completion bash)
complete -o default -F __start_kubectl k
export do="--dry-run=client -o yaml"

k create deployment web --image=nginx:1.27 --replicas=3 $do > web.yaml
k expose deployment web --port=80 $do > web-svc.yaml
k create configmap web-cfg --from-literal=MODE=lab $do > web-cfg.yaml
k explain deployment.spec.strategy --recursive | less
k get pods -o wide --show-labels
```

```yaml Kustomize base and overlay
# apps/web/base/kustomization.yaml
resources:
  - deployment.yaml
  - service.yaml
  - ingress.yaml

# apps/web/overlays/lab-k3s/kustomization.yaml
resources:
  - namespace.yaml   # a Namespace object named web
  - ../../base
namespace: web
patches:
  - target: {kind: Deployment, name: web}
    patch: |-
      - op: replace
        path: /spec/replicas
        value: 2
```

Preview the result, then apply it:

```bash Preview and apply the overlay
kubectl kustomize apps/web/overlays/lab-k3s
kubectl apply -k apps/web/overlays/lab-k3s
```

```bash Helm in five commands
helm repo add podinfo https://stefanprodan.github.io/podinfo
helm install demo podinfo/podinfo -n demo --create-namespace
helm upgrade demo podinfo/podinfo -n demo --set replicaCount=2
helm history demo -n demo
helm rollback demo 1 -n demo
```

```bash Gate: rebuild from git
sudo /usr/local/bin/k3s-uninstall.sh
curl -sfL https://get.k3s.io | sudo sh -
mkdir -p ~/.kube && sudo cp /etc/rancher/k3s/k3s.yaml ~/.kube/config && sudo chown $USER ~/.kube/config
kubectl config rename-context default lab-k3s
rm -rf /tmp/k8s-lab && git clone git@github.com:you/k8s-lab.git /tmp/k8s-lab && cd /tmp/k8s-lab
git switch phase-01/week-02-tools   # until the week 2 pull request is merged
kubectl apply -k apps/web/overlays/lab-k3s
kubectl get all -n web
```

## Gate: Rebuild from git
Uninstall K3s, reinstall it, and redeploy the web app from a fresh clone of the repo with `kubectl apply -k apps/web/overlays/lab-k3s` (the base and overlay you build in week 2, day 6), with no manual fixes.

## Quiz: Check yourself
1. Which command writes a Deployment manifest without creating anything?
   - [x] kubectl create deployment web --image=nginx --dry-run=client -o yaml
   - [ ] kubectl get deployment web -o yaml
   - [ ] kubectl apply --preview
   - [ ] kubectl explain deployment
   Why: --dry-run=client builds the object locally and -o yaml prints it: the fastest way to start a manifest.
2. A readiness probe starts failing. What happens?
   - [x] The Pod is removed from Service endpoints but not restarted
   - [ ] The container is restarted
   - [ ] The Pod is deleted and rescheduled
   - [ ] The node is cordoned
   Why: Readiness controls traffic. Liveness controls restarts.
3. What is a Kustomize overlay?
   - [x] A folder that references a base and patches it for one environment
   - [ ] A Helm values file
   - [ ] A second copy of every manifest
   - [ ] A kubectl plugin
   Why: Overlays keep the shared YAML in one base and only the differences per cluster.
4. Why is the gate "rebuild from git"?
   - [x] It proves the repo, not your memory, holds everything
   - [ ] K3s must be reinstalled weekly
   - [ ] It tests Helm upgrades
   - [ ] It is a CKA task
   Why: Every later phase assumes main is rebuildable. Phase 7 makes it the only way you change clusters.
