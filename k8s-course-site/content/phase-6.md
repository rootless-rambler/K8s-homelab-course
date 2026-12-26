---
phase: 6
name: KubeVirt
weeks: Weeks 22 to 26
span: 5
cluster: lab-k3s and lab-kubeadm
title: Run virtual machines as Kubernetes objects
art: p6
cka: no
links: kv kvinst kvrel
---
Run and manage virtual machines as Kubernetes objects, using the same storage, networking and tooling as your containers.

## Intro
The latest release is KubeVirt v1.10.0 (18 November 2026), built against Kubernetes v1.36 libraries. Check your cluster's Kubernetes version against the support matrix in the KubeVirt docs first, because the matrix can lag behind a new release. K3s is a certified distribution, so the standard install should apply; if something differs, the KubeVirt docs and community notes are the place to look.

## Concepts: What you need to understand

### VM, VMI and virt-launcher
A `VirtualMachine` is the desired VM and can be switched off, like a Deployment. A `VirtualMachineInstance` is the running one, like a Pod. Each VMI lives inside a `virt-launcher` Pod that runs QEMU/KVM, a ship in a bottle, so the scheduler, Services and NetworkPolicies treat it like any other Pod.

**Taught in:** [Week 22, Day 1](#week-22), [Week 23, Day 4](#week-23)

Docs: kv

### The components
KubeVirt is several programs with separate jobs. `virt-operator` installs and upgrades it, `virt-api` and `virt-controller` run cluster-wide, and `virt-handler` is a DaemonSet, one per node, that actually manages the VMs on that node.

**Taught in:** [Week 22, Day 1](#week-22), [Week 22, Day 2](#week-22)

Docs: kvarch

### CDI and DataVolumes
A new VM needs a disk with an operating system on it. The Containerized Data Importer fills PVCs with disk images. A `DataVolume` says "import this URL into a PVC of this size", like a removals company filling an empty room, and a VM can embed one as a `dataVolumeTemplate`.

**Taught in:** [Week 24, Day 1](#week-24), [Week 24, Day 2](#week-24), [Week 24, Day 5](#week-24)

Docs: cdi

### virtctl
`kubectl` knows nothing about VM-specific actions, so `virtctl` is the VM remote control. It handles `start`, `stop`, `console`, `vnc`, `ssh`, `expose` and `migrate`, and should match the cluster's KubeVirt version.

**Taught in:** [Week 22, Day 4](#week-22), [Week 23, Day 2](#week-23), [Week 23, Day 3](#week-23)

Docs: virtctl

### Networking
By default a VM sits on the pod network behind masquerade NAT: the VM hides behind the launcher Pod's IP, a flat behind a shared front door. That is why Services and Ingress work for a VM exactly as for a Pod. Multus can add secondary networks, such as a bridge onto your LAN.

**Taught in:** [Week 25, Day 1](#week-25), [Week 25, Day 2](#week-25), [Week 25, Day 4](#week-25)

Docs: multus

### Live migration
Live migration moves a running VM to another node without switching it off. It needs at least two nodes, hardware virtualisation on both and shared ReadWriteMany storage (NFS, Ceph) so both nodes can reach the disk. Without that, draining a node stops or evicts the VM instead.

**Taught in:** [Week 26, Day 3](#week-26), [Week 26, Day 4](#week-26)

Docs: lm

### Software emulation
VMs normally use the CPU's hardware virtualisation through `/dev/kvm`. If that is missing you can turn on emulation, where software pretends to be a CPU, but VMs then run very slowly. Treat it as a last resort for when hardware virtualisation truly is not available.

**Taught in:** [Week 22, Day 3](#week-22)

Docs: kvinst

## Commands: Commands and manifests

```bash Validate and install
sudo virt-host-validate qemu

export KV_VERSION=$(curl -s https://storage.googleapis.com/kubevirt-prow/release/kubevirt/kubevirt/stable.txt)
cd ~/k8s-lab/clusters/lab-k3s/kubevirt      # pin the manifests in git, then apply from there (week 22)
curl -LO https://github.com/kubevirt/kubevirt/releases/download/${KV_VERSION}/kubevirt-operator.yaml
curl -LO https://github.com/kubevirt/kubevirt/releases/download/${KV_VERSION}/kubevirt-cr.yaml
kubectl apply --server-side -f kubevirt-operator.yaml
kubectl -n kubevirt rollout status deploy/virt-operator
kubectl apply --server-side -f kubevirt-cr.yaml
kubectl -n kubevirt wait kv kubevirt --for condition=Available --timeout=10m
```

Only if the host has no `/dev/kvm`, turn on software emulation (slow, last resort):

```bash Emulation fallback
kubectl -n kubevirt patch kubevirt kubevirt --type=merge \
  -p '{"spec":{"configuration":{"developerConfiguration":{"useEmulation":true}}}}'
```

```yaml A Rocky Linux 10 VM with an imported disk and cloud-init
apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata: {name: rocky1}
spec:
  runStrategy: Always
  dataVolumeTemplates:                # owned by the VM, so deleted with it; week 24 moves rocky1's disks out
    - metadata: {name: rocky1-root}
      spec:
        storage:
          resources: {requests: {storage: 20Gi}}
        source:
          http:
            url: https://dl.rockylinux.org/pub/rocky/10/images/x86_64/Rocky-10-GenericCloud-Base.latest.x86_64.qcow2
  template:
    metadata: {labels: {app: rocky1}}
    spec:
      domain:
        cpu: {cores: 2}
        memory: {guest: 2Gi}
        devices:
          disks:
            - {name: root, disk: {bus: virtio}}
            - {name: cloudinit, disk: {bus: virtio}}
      volumes:
        - name: root
          dataVolume: {name: rocky1-root}
        - name: cloudinit
          cloudInitNoCloud:
            userData: |
              #cloud-config
              user: rocky
              ssh_authorized_keys:
                - ssh-ed25519 AAAA... you@laptop
```

```bash Drive it with virtctl
kubectl get vm,vmi
kubectl get pods -l kubevirt.io/domain=rocky1     # the virt-launcher pod
virtctl stop rocky1 && virtctl start rocky1
virtctl console rocky1                            # Ctrl+] to leave
virtctl ssh rocky@vm/rocky1
virtctl expose vm rocky1 --name=rocky-ssh --port=22 --type=NodePort
virtctl expose vm rocky1 --name=rocky-web --port=80
virtctl migrate rocky1                            # needs RWX storage and 2+ nodes
```

## Gate: VM beside a pod
A VM with an imported root disk and a data disk, reachable by name through a Service from a normal Pod, defined entirely in git manifests, and recoverable after you delete and recreate it.

## Quiz: Check yourself
1. What actually runs QEMU for a KubeVirt VM?
   - [x] A virt-launcher Pod
   - [ ] The kubelet directly
   - [ ] virt-operator
   - [ ] A DaemonSet per VM
   Why: Each VMI gets its own virt-launcher Pod, which is why Pod tooling works on VMs.
2. VirtualMachine versus VirtualMachineInstance?
   - [x] VM is the desired, stoppable definition; VMI is the running instance
   - [ ] They are aliases
   - [ ] VMI is the template, VM is running
   - [ ] VMI is for Windows only
   Why: Stop a VM and its VMI disappears; the VM object and its disks remain.
3. What does live migration need?
   - [x] More than one node and ReadWriteMany storage
   - [ ] Only a NodePort Service
   - [ ] Software emulation
   - [ ] A second KubeVirt install
   Why: Both nodes must reach the same disk while memory is copied across.
4. What fills a PVC with a cloud image?
   - [x] CDI, via a DataVolume
   - [ ] virtctl ssh
   - [ ] Multus
   - [ ] The HPA
   Why: The Containerized Data Importer downloads and converts images into PVCs.
