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
`kube-apiserver` is the only component that talks to etcd. `kube-scheduler` assigns Pods to nodes, `kube-controller-manager` runs the control loops. On every node the `kubelet` runs Pods through the container runtime (containerd) and `kube-proxy` programs Service routing.
- **How to learn this:**
  - **Anchor:** Only the API server talks to etcd; everything else watches the API server.
  - **Inspect or break:** Stop the scheduler or the controller manager and see the quiet symptom each leaves.
  - **Recall check:** Draw the components and which one talks to which, without notes.
  - **Log it:** Note any component you misattributed in `notes/mistakes.md`.
Docs: comp kinit

### kubeadm runs it as static pods
The control plane manifests live in `/etc/kubernetes/manifests`; the kubelet watches that folder and restarts anything you edit. A typo there takes the component down, and `kubectl` may go with it, so use `crictl` and `journalctl`.
- **How to learn this:**
  - **Anchor:** The kubelet runs whatever is in the manifests folder, so editing a file edits the control plane.
  - **Inspect or break:** Break a flag and then an indent in a manifest, and find each error with `crictl` and `journalctl`.
  - **Recall check:** State the folder, who watches it, and why `kubectl` may stop working.
  - **Log it:** Keep the two error messages in `notes/troubleshooting.md`.
Docs: static

### Certificates
`/etc/kubernetes/pki` holds the cluster CA and component certificates, valid for one year by default. `kubeadm certs check-expiration` shows them; an upgrade renews them.
- **How to learn this:**
  - **Anchor:** Component certificates last a year and an upgrade renews them; the CA lasts ten.
  - **Inspect or break:** Run `check-expiration`, renew, hide `apiserver.crt` and read the crash.
  - **Recall check:** Say what renews itself, what needs a manual renew and what needs a restart.
  - **Log it:** Note the expiry date of your cluster in `notes/mistakes.md`.
Docs: certs pki

### etcd and quorum
etcd needs a majority to accept writes: 3 members tolerate 1 failure, 5 tolerate 2. Snapshots with `etcdctl` are your cluster backup; restore with `etcdutl` into a new data dir.
- **How to learn this:**
  - **Anchor:** Quorum is a majority: three members tolerate one loss and five tolerate two.
  - **Inspect or break:** Kill one then two control planes and write your predictions first.
  - **Recall check:** Write the snapshot and restore commands, and which tool does which, from memory.
  - **Log it:** Record each wrong prediction in `notes/mistakes.md`.
Docs: etcd ha

### Upgrades and version skew
One minor version at a time, control plane first, then workers one by one with drain and uncordon. The kubelet may lag the API server by up to three minor versions, never lead it; kubectl stays within one.
- **How to learn this:**
  - **Anchor:** One minor at a time, control plane first, then each node drained, upgraded and uncordoned.
  - **Inspect or break:** Block a drain with a PDB and fix it.
  - **Recall check:** Write the order of commands for the first control plane and for a worker.
  - **Log it:** Note any step you missed in `notes/mistakes.md`.
Docs: upg skew drain

### RBAC
A Role (namespaced) or ClusterRole lists verbs on resources; a RoleBinding or ClusterRoleBinding grants it to a user, group or ServiceAccount. Users are not objects: a client certificate's CN is the username and O the group. `kubectl auth can-i` checks the result.
- **How to learn this:**
  - **Anchor:** Allow-only rules, joined to subjects by bindings, in a namespace or cluster-wide.
  - **Inspect or break:** Use the wrong `apiGroups` or a CSR with no `O` and let `can-i` show you.
  - **Recall check:** Say which object you need for each scope.
  - **Log it:** Note every `can-i` surprise in `notes/mistakes.md`.
Docs: rbac csr

### Extension points
CRI is how the kubelet talks to containerd, CNI is how Pods get networking (Calico, Flannel, Cilium), CSI is how storage drivers plug in. CRDs add new API types, and an operator is a controller that manages them.
- **How to learn this:**
  - **Anchor:** CRI, CNI and CSI are interfaces the node calls out to; CRDs plus an operator extend the API.
  - **Inspect or break:** Move the CNI config away on one node and read the pod event.
  - **Recall check:** Name the CRI socket path, the CNI config folder and what a CSI driver runs.
  - **Log it:** Note any path you got wrong in `notes/mistakes.md`.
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
# install a CNI plugin (Calico, Flannel or Cilium), then print the join command
kubeadm token create --print-join-command
```

```bash etcd snapshot and restore
sudo ETCDCTL_API=3 etcdctl --endpoints=https://127.0.0.1:2379 \
  --cacert=/etc/kubernetes/pki/etcd/ca.crt \
  --cert=/etc/kubernetes/pki/etcd/server.crt \
  --key=/etc/kubernetes/pki/etcd/server.key \
  snapshot save /var/backups/etcd.db

sudo etcdutl snapshot status /var/backups/etcd.db
sudo etcdutl snapshot restore /var/backups/etcd.db --data-dir /var/lib/etcd-restore
# point the etcd static pod's hostPath at /var/lib/etcd-restore
sudo vi /etc/kubernetes/manifests/etcd.yaml
```

```bash Upgrade one minor version
# control plane: point /etc/yum.repos.d/kubernetes.repo at the next minor, then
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

```yaml RBAC and a new user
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
ssh worker1 'sudo systemctl status kubelet containerd --no-pager'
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
