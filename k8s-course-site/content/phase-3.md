---
phase: 3
name: Cluster admin
weeks: Weeks 8 to 12
span: 5
cluster: lab-kubeadm
title: Build, back up, upgrade and repair a kubeadm cluster
art: p3
cka: no
links: kinit dbgc etcd
---
Build, back up, upgrade and repair a kubeadm cluster. This covers the 25% cluster architecture domain and most of the 30% troubleshooting domain. All work happens on lab-kubeadm, in KVM VMs defined in infra/.

## Concepts: What you need to understand

### The control plane
The control plane is the cluster's brain. `kube-apiserver` is the front desk and the only component that talks to etcd, the notebook. `kube-scheduler` picks a node for each new Pod, and `kube-controller-manager` runs the loops that keep reality matching your wishes. On every node the `kubelet` is the foreman that starts Pods through containerd, and `kube-proxy` sets up the Service routing rules.

**Taught in:** [Week 1, Day 1](#week-1), [Week 8, Day 5](#week-8), [Week 12, Day 2](#week-12)

Docs: comp kinit

### kubeadm runs it as static pods
kubeadm keeps the control plane's manifests in `/etc/kubernetes/manifests`. The kubelet watches that folder and restarts anything you change, so editing a file there edits the control plane itself. A typo can take a component down, and `kubectl` may go with it, so you look with `crictl` and `journalctl` instead.

**Taught in:** [Week 8, Day 3](#week-8), [Week 8, Day 5](#week-8), [Week 12, Day 2](#week-12)

Docs: static

### Certificates
Every conversation in the cluster is proved with a certificate, like a passport. `/etc/kubernetes/pki` holds the cluster CA and the component certificates, which are valid for one year by default. `kubeadm certs check-expiration` lists them, and a control plane upgrade renews them.

**Taught in:** [Week 8, Day 5](#week-8), [Week 10, Day 4](#week-10)

Docs: certs pki

### etcd and quorum
etcd keeps the cluster's memory and only accepts writes while a majority of members agree, like a committee vote. Three members survive losing one, and five survive losing two. A snapshot taken with `etcdctl` is your cluster backup, and you restore it with `etcdutl` into a fresh data directory.

**Taught in:** [Week 9, Day 1](#week-9), [Week 9, Day 2](#week-9), [Week 9, Day 4](#week-9), [Week 9, Day 5](#week-9)

Docs: etcd ha

### Upgrades and version skew
You upgrade one minor version at a time, control plane first, then each worker in turn: drain it (move its Pods away), upgrade, then uncordon it (allow Pods back). The kubelet may be up to three minor versions older than the API server but never newer; kubectl stays within one.

**Taught in:** [Week 10, Day 1](#week-10), [Week 10, Day 2](#week-10), [Week 10, Day 3](#week-10)

Docs: upg skew drain

### RBAC
RBAC decides who may do what. A Role (one namespace) or ClusterRole (whole cluster) lists allowed verbs on resources, and a RoleBinding or ClusterRoleBinding hands that to a user, group or ServiceAccount, like giving someone a staff badge. Users are not objects: the CN in a client certificate is the username and O is the group. `kubectl auth can-i` checks the result.

**Taught in:** [Week 11, Day 1](#week-11), [Week 11, Day 2](#week-11), [Week 11, Day 3](#week-11)

Docs: rbac csr

### Extension points
Kubernetes does not hard-code everything; it calls out through plug-in interfaces. CRI is how the kubelet talks to the container runtime (containerd), CNI gives Pods their networking (Calico, Flannel, Cilium) and CSI lets storage drivers plug in. CRDs add new kinds of object to the API, and an operator is the controller that acts on them.

**Taught in:** [Week 11, Day 4](#week-11), [Week 11, Day 5](#week-11)

Docs: cni crd op

## Checklist: Break/fix scenarios to cover
- bf1: A node stuck NotReady
- bf2: A stopped kubelet or container runtime
- bf3: A typo in a static pod manifest
- bf4: Broken cluster DNS
- bf5: A Service with the wrong selector
- bf6: A NetworkPolicy that blocks too much
- bf7: A pod that cannot be scheduled

## Commands: Commands and manifests

```bash Node prep and kubeadm init (Rocky)
# every node
sudo swapoff -a && sudo sed -i '/ swap / s/^/#/' /etc/fstab
sudo modprobe overlay && sudo modprobe br_netfilter
echo -e "net.bridge.bridge-nf-call-iptables=1\nnet.ipv4.ip_forward=1" | sudo tee /etc/sysctl.d/k8s.conf
sudo sysctl --system
containerd config default | sudo tee /etc/containerd/config.toml
sudo sed -i 's/SystemdCgroup = false/SystemdCgroup = true/' /etc/containerd/config.toml
sudo systemctl enable --now containerd kubelet

# control plane
sudo kubeadm init --control-plane-endpoint=cp.lab:6443 --pod-network-cidr=10.244.0.0/16
mkdir -p $HOME/.kube && sudo cp /etc/kubernetes/admin.conf $HOME/.kube/config
sudo chown $(id -u):$(id -g) $HOME/.kube/config
```

Install Calico as in week 8 (any CNI plugin works), then print the join command for the workers:

```bash Print the join command
kubeadm token create --print-join-command
```

```bash etcd snapshot and restore
sudo ETCDCTL_API=3 etcdctl --endpoints=https://127.0.0.1:2379 \
  --cacert=/etc/kubernetes/pki/etcd/ca.crt \
  --cert=/etc/kubernetes/pki/etcd/server.crt \
  --key=/etc/kubernetes/pki/etcd/server.key \
  snapshot save /var/backups/etcd.db

sudo etcdutl snapshot status /var/backups/etcd.db
# restore: first move the kube-apiserver, controller-manager and scheduler manifests out
sudo etcdutl snapshot restore /var/backups/etcd.db --data-dir /var/lib/etcd-restore
# point the etcd-data hostPath in etcd.yaml at /var/lib/etcd-restore, then move the three manifests back
sudo vi /etc/kubernetes/manifests/etcd.yaml
```

```bash Upgrade one minor version
# control plane: point the repo file at the next minor, then install kubeadm
sudo vi /etc/yum.repos.d/kubernetes.repo
sudo dnf install -y 'kubeadm-1.37.*' --disableexcludes=kubernetes
sudo kubeadm upgrade plan
sudo kubeadm upgrade apply v1.37.x
kubectl drain cp1 --ignore-daemonsets
sudo dnf install -y 'kubelet-1.37.*' 'kubectl-1.37.*' --disableexcludes=kubernetes
sudo systemctl daemon-reload && sudo systemctl restart kubelet
kubectl uncordon cp1

# each worker in turn: same packages, but
sudo kubeadm upgrade node
```

```bash RBAC and a new user
k create ns dev
k create role pod-reader --verb=get,list,watch --resource=pods -n dev
k create rolebinding jane-reads --role=pod-reader --user=jane -n dev
k auth can-i list pods -n dev --as=jane      # yes
k auth can-i delete pods -n dev --as=jane    # no

openssl genrsa -out jane.key 2048
openssl req -new -key jane.key -subj "/CN=jane/O=dev" -out jane.csr
cat <<EOF | kubectl apply -f -
apiVersion: certificates.k8s.io/v1
kind: CertificateSigningRequest
metadata: {name: jane}
spec:
  request: $(base64 -w0 jane.csr)
  signerName: kubernetes.io/kube-apiserver-client
  usages: [client auth]
EOF
k certificate approve jane
k get csr jane -o jsonpath='{.status.certificate}' | base64 -d > jane.crt
k config set-credentials jane --client-key=jane.key --client-certificate=jane.crt --embed-certs
k config set-context jane@lab --cluster=kubernetes --user=jane --namespace=dev
```

```bash Troubleshooting toolkit
k get nodes; k describe node worker1 | sed -n '/Conditions/,/Addresses/p'
ssh lab@worker1 'sudo systemctl status kubelet containerd --no-pager'
sudo journalctl -u kubelet -n 50 --no-pager
sudo crictl ps -a                    # works when the API server is down
sudo crictl logs <container-id>
ls /etc/kubernetes/manifests/
k -n kube-system logs -l k8s-app=kube-dns
k get endpointslices -l kubernetes.io/service-name=web   # empty = selector mismatch
k get events -A --sort-by=.lastTimestamp | tail -20
```

## Gate: Rebuild with no notes
Build a fresh cluster from the VMs, upgrade it one minor version, take and restore an etcd backup, and fix three scenarios you haven't seen before. Commit the scripts and your notes, and tag `phase-03-complete`.

## Quiz: Check yourself
1. How many failed members can a 3-member etcd cluster survive?
   - [x] 1
   - [ ] 0
   - [ ] 2
   - [ ] 3
   Why: Quorum is a majority: 2 of 3 must agree, so one can fail.
2. Where does kubeadm keep the control plane static pod manifests?
   - [x] /etc/kubernetes/manifests
   - [ ] /var/lib/kubelet/pods
   - [ ] /etc/kubernetes/pki
   - [ ] /opt/cni/bin
   Why: The kubelet watches that folder and runs whatever it finds there.
3. A Service resolves in DNS but has no endpoints. First suspect?
   - [x] Its selector does not match the Pods' labels
   - [ ] CoreDNS is down
   - [ ] The node is NotReady
   - [ ] The etcd snapshot is old
   Why: DNS working rules out CoreDNS; empty endpoints means no Pod matched the selector (or none are Ready).
4. What order does a kubeadm upgrade follow?
   - [x] Control plane first, then workers one at a time
   - [ ] Workers first, then control plane
   - [ ] All nodes at once
   - [ ] Only the control plane
   Why: The kubelet may lag the API server but must never be newer than it.
