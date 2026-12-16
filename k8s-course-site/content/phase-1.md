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
You declare objects in YAML; `kubectl apply` sends them to the API server, which stores them (SQLite on K3s, etcd on kubeadm). Controllers loop forever to make reality match.

- **How to learn this:** Anchor on a loop: you write the spec, controllers compare it with reality and act. Edit a live object with `kubectl edit` and watch the controller undo or keep it; say the loop out loud from memory.

Docs: objs comp

### Pods, ReplicaSets, Deployments
A Pod is one or more containers sharing a network namespace and volumes, and it is disposable. A Deployment owns ReplicaSets that keep N identical Pods running and roll them over on change.

- **How to learn this:** Anchor on ownership: Deployment owns ReplicaSet owns Pod. Delete a pod and a ReplicaSet and see what comes back; sketch the chain from memory and log any selector mismatch in `notes/mistakes.md`.

Docs: pods rs deploy

### Services and Ingress
A Service gives a stable virtual IP and DNS name (`web.shop.svc.cluster.local`) to whichever Pods match its label selector. Ingress routes HTTP by host and path to Services; K3s ships Traefik as its controller.

- **How to learn this:** Anchor on a selector that becomes endpoints. Break the label and read the empty endpoints; trace a request hop by hop without notes.

Docs: svc ing k3snet

### Config and probes
ConfigMaps and Secrets inject settings as environment variables or files. A failing *liveness* probe restarts the container; a failing *readiness* probe takes the Pod out of Service endpoints; a *startup* probe protects slow boots.

- **How to learn this:** Anchor on who reacts to a probe failure: restart, or removal from endpoints. Make each probe fail on purpose and say from memory which one acted.

Docs: cm sec probes

### Storage
A PersistentVolumeClaim asks for storage; a StorageClass provisions the PersistentVolume. On K3s the default class is `local-path`, a directory on the node.

- **How to learn this:** Anchor on claim, class, volume. Delete a pod and then the claim to see data survive then vanish; write a PVC from memory.

Docs: pv k3sst

### Helm and Kustomize
Helm installs templated charts with a values file and keeps release history you can roll back. Kustomize patches plain YAML with a base and overlays, and is built into `kubectl apply -k`. Both are in the CKA scope.

- **How to learn this:** Anchor on templates (Helm) versus patches (Kustomize). Break a value or patch target and read the error; write one of each from memory and note which you reach for first.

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

# apps/web/overlays/lab-k3s/kustomization.yaml
resources:
  - ../../base
namespace: web
patches:
  - target: {kind: Deployment, name: web}
    patch: |-
      - op: replace
        path: /spec/replicas
        value: 2

# preview, then apply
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
git clone git@github.com:you/k8s-lab.git && cd k8s-lab
kubectl apply -k apps/web/overlays/lab-k3s
kubectl get all -n web
```

## Gate: Rebuild from git
Uninstall K3s, reinstall it, and redeploy your week 1 project from the repo with `kubectl apply -k`, with no manual fixes.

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
