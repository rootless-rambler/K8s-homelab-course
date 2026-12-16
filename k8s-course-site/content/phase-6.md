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
A `VirtualMachine` is the desired VM, which can be stopped. A `VirtualMachineInstance` is the running one. Each VMI lives inside a `virt-launcher` Pod that hosts QEMU/KVM, so the scheduler, Services and NetworkPolicies treat it like any Pod.

**How to learn this:** Anchor on VM as Deployment-like, VMI as Pod-like, with QEMU inside a launcher pod. Inspect `kubectl get vm,vmi,pod`. Recall: draw the chain from memory.

Docs: kv

### The components
`virt-operator` installs and upgrades KubeVirt; `virt-api` and `virt-controller` run cluster-wide; `virt-handler` is a DaemonSet that manages VMs on each node.

**How to learn this:** Anchor on operator installs, api serves, controller schedules, handler runs on each node. Inspect `kubectl -n kubevirt get pods -o wide`. Recall: say which one is a DaemonSet.

Docs: kvarch

### CDI and DataVolumes
The Containerized Data Importer fills PVCs with disk images. A `DataVolume` says "import this URL into a PVC of this size"; a VM can embed one as a `dataVolumeTemplate`.

**How to learn this:** Anchor on a DataVolume as a request to fill a PVC. Inspect `kubectl get dv,pvc` and the importer pod logs. Recall: say which disks survive a VM delete.

Docs: cdi

### virtctl
A helper CLI for what kubectl can't do: `start`, `stop`, `console`, `vnc`, `ssh`, `expose` and `migrate`.

**How to learn this:** Anchor on virtctl as what kubectl cannot do. Practise `virtctl console`, `ssh`, `expose` and `migrate`. Keep it at the cluster's version.

Docs: virtctl

### Networking
By default a VM sits on the pod network behind masquerade NAT, so Services and Ingress work as for Pods. Multus adds secondary networks, such as a bridge onto your LAN.

**How to learn this:** Anchor on masquerade NAT behind the launcher pod's IP. Inspect `ip a` in the guest and Service endpoints. Recall: say why a Service works for a VM.

Docs: multus

### Live migration
Moving a running VM to another node needs more than one node and shared ReadWriteMany storage (NFS, Ceph). Without it, draining a node stops or evicts the VM instead.

**How to learn this:** Anchor on two nodes, KVM on both and ReadWriteMany storage. Inspect `kubectl get vmim` during a migration. Recall: list the prerequisites.

Docs: lm

### Software emulation
If `/dev/kvm` is missing you can enable emulation, but VMs run very slowly. Use it only when hardware virtualisation truly isn't available.

**How to learn this:** Anchor on emulation as a last resort. Compare boot times with and without it, and look for `accel=kvm` on the host.

Docs: kvinst

## Commands: Commands and manifests

```bash Validate and install
sudo virt-host-validate qemu

export VERSION=$(curl -s https://storage.googleapis.com/kubevirt-prow/release/kubevirt/kubevirt/stable.txt)
kubectl create -f https://github.com/kubevirt/kubevirt/releases/download/$VERSION/kubevirt-operator.yaml
kubectl create -f https://github.com/kubevirt/kubevirt/releases/download/$VERSION/kubevirt-cr.yaml
kubectl -n kubevirt wait kv kubevirt --for condition=Available --timeout=10m

# only if there is no /dev/kvm:
kubectl -n kubevirt patch kubevirt kubevirt --type=merge \
  -p '{"spec":{"configuration":{"developerConfiguration":{"useEmulation":true}}}}'
```

```yaml A Rocky VM with an imported disk and cloud-init
apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata: {name: rocky-vm}
spec:
  runStrategy: Always
  dataVolumeTemplates:
    - metadata: {name: rocky-root}
      spec:
        storage:
          resources: {requests: {storage: 20Gi}}
        source:
          http:
            url: https://dl.rockylinux.org/pub/rocky/9/images/x86_64/Rocky-9-GenericCloud-Base.latest.x86_64.qcow2
  template:
    metadata: {labels: {app: rocky-vm}}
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
          dataVolume: {name: rocky-root}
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
kubectl get pods -l kubevirt.io/domain=rocky-vm     # the virt-launcher pod
virtctl stop rocky-vm && virtctl start rocky-vm
virtctl console rocky-vm                            # Ctrl+] to leave
virtctl ssh rocky@vm/rocky-vm
virtctl expose vm rocky-vm --name=rocky-ssh --port=22 --type=NodePort
virtctl expose vm rocky-vm --name=rocky-web --port=80
virtctl migrate rocky-vm                            # needs RWX storage and 2+ nodes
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
