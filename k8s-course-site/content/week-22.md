---
week: 22
phase: 6
title: KubeVirt prerequisites and install
short: Prerequisites and install
cluster: lab-k3s
branch: phase-06/week-22-kubevirt-install
summary: Run `virt-host-validate qemu` on the host. Install the KubeVirt operator and create the KubeVirt custom resource, then wait for it to report available. Know what the software emulation fallback is and why you should only use it when hardware virtualisation is missing. Install `virtctl`.
lede: You check that the Rocky host can run KVM guests for Kubernetes, install KubeVirt on lab-k3s from pinned manifests in git, compare a VM under hardware virtualisation with one under software emulation, and install virtctl. By Sunday you can uninstall and reinstall KubeVirt from the repo in minutes.
links: kvinst kvarch virtctl kvrel
---
Phase 6 is about running whole virtual machines (VMs) inside Kubernetes, next to your containers, with the same `kubectl`, the same storage and the same networking. This week you only install the machinery and look at how it works. Week 23 writes your first real VMs, week 24 gives them disks that last, week 25 networks them and week 26 moves them between nodes.

Phase 6 runs on lab-k3s, which is K3s installed directly on the Rocky host. That matters: VMs need the CPU's virtualisation features, and on lab-k3s they use the host's KVM directly, with nothing in between. Week 26 goes back to lab-kubeadm for live migration, where the nodes are themselves VMs and you'll need nested virtualisation.

KubeVirt v1.10.0 (18 November 2026) was the latest release when this page was written. Newer releases may be out by the time you read this. Day 1 shows you how to check the current stable version, and you use that one everywhere this page says `KV_VERSION`. Where a field or behaviour might differ between versions, the page says so and shows you how to check it on your own cluster.

Each day has the usual shape: **Learn** (plain-English teaching, read it first), **Do** (steps, each with what you should see), **Check yourself** (answers hidden until you click). If a day needs a page on another website, a box at the top of the day says so in bold. Links at the bottom are optional extras.

### What you'll have by Sunday
- KubeVirt installed on lab-k3s from manifests pinned in `clusters/lab-k3s/kubevirt/`, with the configuration in the KubeVirt custom resource in git.
- `virtctl` installed at the same version as the cluster.
- `notes/kubevirt-arch.md`: what each component does and which pod runs it.

### This week's git habit
- Work on the branch `phase-06/week-22-kubevirt-install`; the weekend merges it.
- Download install manifests into the repo and apply them from there, never straight from a URL, so a rebuild gets the exact version you tested.
- Every day ends with a commit, even if it is only notes.

## Day 1: How KubeVirt works, and checking the host
Goal: Know each KubeVirt component and what it needs from the node, and prove the Rocky host can provide it.

:::note
**Outside reading needed today: none.** Everything you need is on this page, including the component diagram. The links at the bottom are optional extras.
:::

### Learn (30 min)

#### The problem: two worlds on one machine
Up to now everything in your cluster has been a container. A container is just a normal Linux process with walls around it: it shares the host's kernel, starts in a second, and is cheap. But some things don't fit in a container: an old application that needs a full operating system, something that needs a different kernel, a Windows server, or an appliance a vendor only ships as a disk image. Those need a **virtual machine**: a pretend computer with its own virtual CPU, memory, disks and network card, running its own complete operating system.

You already run VMs on the Rocky host with libvirt (lab-kubeadm's nodes, since week 8). The trouble is that they live in a different world from your cluster: different commands, different networking, different storage, no `kubectl`. **KubeVirt** joins the two worlds. It teaches Kubernetes a new kind of object, "a virtual machine", so you can describe a VM in YAML, `kubectl apply` it, and give it Services, storage and NetworkPolicies just like a pod.

#### The big trick: a VM is a process, so put it in a pod
Here is the idea that makes KubeVirt simple to reason about. On Linux, a running VM is a program called **QEMU**. QEMU pretends to be the computer's hardware (disks, network card, screen), and asks the kernel's **KVM** module to run the guest's instructions directly on the real CPU at nearly full speed. QEMU is an ordinary process with a process ID that you can see in `ps`.

Kubernetes is very good at running processes in pods. So KubeVirt runs each VM's QEMU process **inside a pod**. That pod is called the **virt-launcher** pod. To the scheduler it is just a pod that asks for some CPU and memory, so everything you know about scheduling, labels, Services and NetworkPolicies applies to it.

The analogy: a container is a tenant renting a room in a shared house (sharing the kitchen, which is the host kernel). A VM is a caravan parked in the garden: it brings its own kitchen (its own kernel). KubeVirt's trick is to give each caravan a parking space with a numbered permit (the pod), so the landlord (Kubernetes) can manage caravans with the same rules as rooms. Where it breaks down: a caravan can't share anything with the house, but a VM still uses the host's real CPU and memory through KVM.

#### Three objects you will meet
KubeVirt adds new object types (custom resources) to the API. Two matter most, and they mirror things you already know:

| KubeVirt object | Short name | What it is | Like a... |
|---|---|---|---|
| `VirtualMachine` | `vm` | The long-lived definition: "this VM should exist, with this hardware, and be on or off" | Deployment (or a StatefulSet with one replica) |
| `VirtualMachineInstance` | `vmi` | One running copy of that VM. It exists only while the VM is on | Pod |
| `virt-launcher-<name>-xxxxx` pod | (a normal pod) | The pod that actually holds the QEMU process for one VMI | The container inside the pod |

```text The chain from your YAML to a running guest
VirtualMachine "fedora1"           you write this; it can be stopped and still exist
  └─ VirtualMachineInstance "fedora1"   created when the VM is started, deleted when stopped
       └─ Pod "virt-launcher-fedora1-abcde"   normal pod, scheduled like any other
            └─ container "compute"
                 └─ libvirt + QEMU process   the actual virtual computer
                      └─ guest OS (Fedora, Rocky, ...)
```

Turn the VM off and the VMI and pod disappear, but the VM object (and its disks) stay. That is exactly like scaling a Deployment to zero.

#### The components: who does what
When you install KubeVirt, four kinds of program run in the `kubevirt` namespace. Think of a hotel.

- **virt-operator** (a Deployment) is the building contractor. It installs the other components, and upgrades or removes them when you ask. You only talk to it once, through a single `KubeVirt` object.
- **virt-api** (a Deployment) is the front desk. It checks every VM object you submit (rejecting bad ones before they are stored) and handles the extra doors kubectl doesn't have: the serial console, the VNC screen and port forwarding.
- **virt-controller** (a Deployment) is the booking office. It watches for new VMIs, and for each one creates a virt-launcher pod for the scheduler to place. It also drives migrations (week 26).
- **virt-handler** (a **DaemonSet**, one per node) is the floor manager who lives on each floor. Once a launcher pod lands on its node, virt-handler tells it to start the VM, prepares the node (network plumbing, devices) and reports the VM's real state back. It has to be on every node because that work can only be done locally.

The **device plugin** is part of virt-handler. It advertises `/dev/kvm` to Kubernetes as a resource called `devices.kubevirt.io/kvm`, just like a GPU. Launcher pods ask for one; ordinary pods don't, so they never see `/dev/kvm`.

#### What the node must provide
For QEMU to use KVM, the host needs:
- **Hardware virtualisation** in the CPU: Intel VT-x (CPU flag `vmx`) or AMD-V (flag `svm`), turned on in the BIOS/UEFI.
- **`/dev/kvm`**: the device file the `kvm` kernel module creates when that works.
- **`/dev/vhost-net`** (fast virtual networking done in the kernel) and **`/dev/net/tun`** (virtual network cards).
- On SELinux hosts like Rocky, the **`container-selinux`** package, new enough for KubeVirt's policy. Rocky ships it; you just check it's there.

`virt-host-validate qemu`, from the libvirt tools you installed in week 8, checks most of this in one go and prints PASS, WARN or FAIL per line.

#### Words you just met
| Word | Plain meaning |
|---|---|
| VM (virtual machine) | A pretend computer running its own full operating system |
| Guest / host | The OS inside the VM / the real machine underneath |
| QEMU | The program that is the virtual computer |
| KVM | The Linux kernel feature that lets QEMU run guest code directly on the CPU |
| libvirt | A management layer around QEMU (`virsh` is its CLI) |
| VirtualMachine (vm) | KubeVirt's long-lived VM definition |
| VirtualMachineInstance (vmi) | One running VM |
| virt-launcher pod | The pod that holds one VMI's QEMU process |
| virt-handler | DaemonSet: the per-node agent that starts VMs and prepares the node |
| Device plugin | A way for a node to advertise special hardware (here `/dev/kvm`) as a resource |

### Do
1. **Start the branch and check versions.**
   ```bash
   kubectl config use-context lab-k3s
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-06/week-22-kubevirt-install
   kubectl version
   curl -s https://storage.googleapis.com/kubevirt-prow/release/kubevirt/kubevirt/stable.txt; echo
   ```
   You should see something like:
   ```text Expected output, roughly
   Client Version: v1.35.1
   Kustomize Version: v5.7.1
   Server Version: v1.35.1+k3s1
   v1.10.0
   ```
   How to read it: the server line is your K3s version; the last line is the current stable KubeVirt release (it may be newer than v1.10.0). The KubeVirt docs have a support matrix saying which Kubernetes versions each release is tested against; it is in the installation page linked at the bottom. If your Kubernetes is far newer than the KubeVirt release, write that down as a risk, but don't stop: KubeVirt usually works on the next Kubernetes version too.

2. **Check the host's virtualisation support.**
   ```bash
   sudo virt-host-validate qemu
   grep -Ec '(vmx|svm)' /proc/cpuinfo
   lsmod | grep -E '^kvm|vhost'
   ls -l /dev/kvm /dev/vhost-net /dev/net/tun
   rpm -q container-selinux k3s-selinux
   ```
   You should see something like:
   ```text Expected output, roughly
     QEMU: Checking for hardware virtualization                 : PASS
     QEMU: Checking if device '/dev/kvm' exists                 : PASS
     QEMU: Checking if device '/dev/kvm' is accessible          : PASS
     QEMU: Checking if device '/dev/vhost-net' exists           : PASS
     QEMU: Checking if device '/dev/net/tun' exists             : PASS
     ...
     QEMU: Checking for device assignment IOMMU support         : WARN (IOMMU appears to be disabled ...)
   16
   kvm_intel             425984  0
   kvm                  1384448  1 kvm_intel
   vhost_net              36864  0
   crw-rw-rw-. 1 root kvm  10, 232 ... /dev/kvm
   crw-rw-rw-. 1 root kvm  10, 238 ... /dev/vhost-net
   crw-rw-rw-. 1 root root 10, 200 ... /dev/net/tun
   container-selinux-2.2xx.x-1.el10.noarch
   k3s-selinux-1.x-x.el10.noarch
   ```
   How to read it: every KVM, `/dev/kvm`, `vhost-net` and `tun` line must say PASS. The `grep` count is the number of CPU threads with the virtualisation flag; anything above zero is good. A WARN about **IOMMU** only matters for passing real PCI devices (like a GPU) into a VM, which this course doesn't do, so ignore it. (On AMD you see `kvm_amd` instead of `kvm_intel`.)

   If hardware virtualisation FAILs or the grep prints `0`, it is switched off in the BIOS/UEFI: reboot into the firmware setup and enable "Intel VT-x"/"Virtualization Technology" or "SVM Mode". If `/dev/vhost-net` is missing, load it:

   ```bash
   sudo modprobe vhost_net
   ```

   If `rpm -q` says a package is not installed, install it (shown for `container-selinux`):

   ```bash
   sudo dnf install -y container-selinux
   ```

3. **Free some memory for VMs.** lab-kubeadm's VMs use most of the host's RAM and are not needed until week 26. Shut them down cleanly; they keep their disks and state:
   ```bash
   for vm in worker2 worker1 cp3 cp2 cp1 lb1; do sudo virsh shutdown $vm 2>/dev/null; done
   sleep 60; sudo virsh list --all
   free -g
   ```
   You should see every VM as `shut off` (some may not exist if you removed `cp2`, `cp3` or `lb1` after week 9; that's fine) and the `available` column in `free -g` grow by several GB. If one still says `running` after a minute, its guest ignored the shutdown request: wait a little more, then hard power it off (safe for a stopped cluster):

   ```bash
   sudo virsh destroy <vm>
   ```

   If they start again at every host boot and you're short of memory, run this for each:

   ```bash
   sudo virsh autostart --disable <vm>
   ```

4. **Write down the architecture in your own words.** Create `notes/kubevirt-arch.md` and draw the chain and the components from the Learn section from memory (a text diagram like the one above is fine). For each component write: Deployment or DaemonSet, and one sentence on its job. Add one line saying which pod the QEMU process of a VM lives in. You'll extend this file through the phase.

5. **Look for `/dev/kvm` from an ordinary pod.** This proves that VMs get special treatment:
   ```bash
   kubectl run vhv --rm -it --restart=Never --image=registry.access.redhat.com/ubi10/ubi -- ls -l /dev/kvm
   ```
   You should see:
   ```text Expected output, roughly
   ls: cannot access '/dev/kvm': No such file or directory
   pod "vhv" deleted
   ```
   The device exists on the host, but an ordinary pod gets only a small, safe set of devices. Once KubeVirt is installed tomorrow, its device plugin hands `/dev/kvm` only to pods that ask for the `devices.kubevirt.io/kvm` resource, which are the launcher pods. The pod is deleted automatically because of `--rm`.

6. **Commit.**
   ```bash
   git add notes && git commit -m "notes: kubevirt architecture and host check"
   ```

**Break/fix.** Step 5 is today's experiment: an ordinary pod looking for `/dev/kvm`. Explain the result before opening the answer.

:::details Break/fix answer (try it first)
The device does not exist inside an ordinary pod. Containers only get a minimal set of devices unless something grants more. KubeVirt's device plugin grants `/dev/kvm` to pods that request `devices.kubevirt.io/kvm`, which only launcher pods do. So nothing else in the cluster can reach KVM by accident.
:::

### Check yourself
:::details What is the relationship between a VM, a VMI and a virt-launcher pod?
The VirtualMachine is the long-lived definition (like a Deployment). Starting it creates a VirtualMachineInstance, one running copy (like a pod). Each VMI is hosted by one virt-launcher pod, whose `compute` container runs libvirt and the QEMU process that is the VM. Stopping the VM deletes the VMI and its pod; the VM object stays.
:::

:::details Which component runs on every node, and why does it need to?
virt-handler, a DaemonSet. Starting a VM, setting up its network plumbing and handing out `/dev/kvm` all happen on the node where the launcher pod runs, so an agent must live on each node.
:::

:::details Which three device files does a node need for KVM VMs with networking?
`/dev/kvm` (hardware virtualisation), `/dev/vhost-net` (fast in-kernel networking) and `/dev/net/tun` (virtual network cards).
:::

:::details Why is a VM "just a pod" to the scheduler?
Because the VM's QEMU process runs inside a virt-launcher pod with ordinary CPU and memory requests. The scheduler places that pod like any other, so node selectors, taints, affinity, Services and NetworkPolicies all apply to the VM.
:::

### Extra reading (optional, not needed to finish today)
- The [KubeVirt architecture document](https://github.com/kubevirt/kubevirt/blob/main/docs/architecture.md) has the project's own diagram, useful to check your notes against.
- The [installation page of the user guide](https://kubevirt.io/user-guide/cluster_admin/installation/) holds the support matrix and requirements.

Docs: kvinst kvarch kv

## Day 2: Install the operator and the KubeVirt resource
Goal: Install KubeVirt from manifests pinned in git, wait for it to report Available, and understand what the operator created.

:::note
**Outside reading needed today: none.** The commands download the manifests from the KubeVirt GitHub releases page, but you don't need to read anything there.
:::

### Learn (20 min)

#### The problem: installing something with many moving parts
KubeVirt is not one program. It is CRDs (new object types), RBAC rules, three Deployments, a DaemonSet, webhooks and certificates, and they must be upgraded together without breaking running VMs. Doing that by hand would be error-prone, so KubeVirt uses the **operator pattern**, which you met in week 11 (Day 4, CRDs and an operator).

#### The analogy: a contractor and a work order
Imagine hiring a building contractor. First the contractor arrives (you install the **operator**). They do nothing until you hand them a **work order** saying what to build (you create the **`KubeVirt` custom resource**). The contractor reads the order, builds everything on it, and keeps checking the building matches the order. Change the order and they change the building; tear up the order and they demolish what they built.

Where it breaks down: a real contractor goes home. The operator stays running forever, because it is a controller loop (week 1, Day 3): desired state is the `KubeVirt` resource, actual state is the components in the cluster.

#### The two manifests
Each KubeVirt release publishes two files:

| File | What is in it |
|---|---|
| `kubevirt-operator.yaml` | The `kubevirt` namespace, the CRDs (including the `KubeVirt` kind itself), RBAC, and the `virt-operator` Deployment |
| `kubevirt-cr.yaml` | One small `KubeVirt` object: the work order |

Order matters. The `KubeVirt` kind is defined by a CRD inside the operator file, so until that is applied, the API server has never heard of a `KubeVirt` and will reject the work order. You will see that error on purpose.

Here is the work order, annotated. Yours will look like this for v1.10.0; later versions may add fields.

```yaml kubevirt-cr.yaml (annotated)
apiVersion: kubevirt.io/v1        # KubeVirt's main API group, version v1
kind: KubeVirt                    # the "work order" type, defined by a CRD in the operator file
metadata:
  name: kubevirt                  # there is exactly one, by convention named kubevirt
  namespace: kubevirt
spec:
  certificateRotateStrategy: {}   # defaults for the internal TLS certificates
  configuration:                  # cluster-wide KubeVirt settings live here (Day 5)
    developerConfiguration:
      featureGates: []            # optional features you switch on by name
  customizeComponents: {}         # advanced: patch the components the operator creates
  imagePullPolicy: IfNotPresent
  workloadUpdateStrategy: {}      # what to do with running VMs on upgrade (Day 5)
```

#### Why `--server-side`
`kubectl apply` normally stores a full copy of what you applied in an annotation on the object, so it can work out the difference next time. Annotations have a size limit of about 256 KB, and KubeVirt's CRDs are bigger than that, so a normal apply fails with `metadata.annotations: Too long`. **Server-side apply** (`kubectl apply --server-side`) keeps that bookkeeping on the API server instead, in a field called `managedFields`, so there's no giant annotation. Use it for both files.

#### How you know it's done
The `KubeVirt` resource has **conditions** in its status, just like a Deployment. `Available=True` means all components are running and ready. `kubectl wait ... --for condition=Available` blocks until that's true, which makes scripts reliable. The resource also has a `phase` that ends at `Deployed`.

#### Why pin manifests in git
If your install script always fetched "the latest", a rebuild in week 30 could silently install a different version from the one you tested. So you download the two files once, commit them with a `VERSION` file, and always apply from the repo.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Operator | A controller that installs and manages another piece of software |
| Custom resource (CR) | An object of a type added by a CRD, here the `KubeVirt` work order |
| Server-side apply | `kubectl apply` where the API server tracks field ownership, avoiding the big annotation |
| Condition | A named true/false status on an object, like `Available` |
| Pinning | Fixing a version in git so every install is the same |

### Do
1. **Download the manifests into the repo.**
   ```bash
   cd ~/k8s-lab
   export KV_VERSION=$(curl -s https://storage.googleapis.com/kubevirt-prow/release/kubevirt/kubevirt/stable.txt); echo $KV_VERSION
   mkdir -p clusters/lab-k3s/kubevirt && cd clusters/lab-k3s/kubevirt
   curl -LO https://github.com/kubevirt/kubevirt/releases/download/${KV_VERSION}/kubevirt-operator.yaml
   curl -LO https://github.com/kubevirt/kubevirt/releases/download/${KV_VERSION}/kubevirt-cr.yaml
   echo "$KV_VERSION" > VERSION
   ls -l; grep -m3 'image:' kubevirt-operator.yaml
   ```
   You should see the version (for example `v1.10.0`), three files, and lines like `image: quay.io/kubevirt/virt-operator:v1.10.0`. Check the file sizes: the operator file is several hundred KB. If it is only a few bytes, `curl` saved an error page ("Not Found"), usually because `KV_VERSION` was empty; echo it and retry.

2. **Break it on purpose: apply the work order before the contractor.**
   ```bash
   kubectl apply --server-side -f kubevirt-cr.yaml
   ```
   You should see an error roughly like:
   ```text Expected output, roughly
   error: resource mapping not found for name: "kubevirt" namespace: "kubevirt" from "kubevirt-cr.yaml":
   no matches for kind "KubeVirt" in version "kubevirt.io/v1"
   ensure CRDs are installed first
   ```
   Read it: "no matches for kind" means the API server doesn't know this object type. That is the CRD that ships in the operator file. Nothing was created, so there is nothing to clean up.

3. **Install in the right order and wait.**
   ```bash
   kubectl apply --server-side -f kubevirt-operator.yaml
   kubectl -n kubevirt rollout status deploy/virt-operator
   kubectl apply --server-side -f kubevirt-cr.yaml
   kubectl -n kubevirt wait kv kubevirt --for condition=Available --timeout=10m
   kubectl -n kubevirt get pods -o wide
   ```
   The first apply prints many lines ending in `serverside-applied`. `rollout status` ends with `successfully rolled out`. The `wait` can take several minutes while images download, then prints `kubevirt.kubevirt.io/kubevirt condition met`. The pod list looks roughly like:
   ```text Expected output, roughly
   NAME                               READY   STATUS    RESTARTS   AGE
   virt-api-6d4c8b7f9-k2x8p           1/1     Running   0          3m
   virt-controller-7b9f5c6d8-4nqzt    1/1     Running   0          2m
   virt-controller-7b9f5c6d8-w8rjm    1/1     Running   0          2m
   virt-handler-9xk2l                 1/1     Running   0          2m
   virt-operator-5f8c7d9b6-hp4tz      1/1     Running   0          5m
   virt-operator-5f8c7d9b6-r7m2c      1/1     Running   0          5m
   ```
   Read it against your notes: Deployments have a hash in the middle of the name (`virt-api-6d4c8b7f9-...`), the DaemonSet's pod (`virt-handler-9xk2l`) does not. You have one `virt-handler` because you have one node. The number of api and controller replicas may differ.

   If the `wait` times out, look at `kubectl -n kubevirt get pods` for anything not `Running`, then `kubectl -n kubevirt describe pod <name>` and read the Events. The most common problem is `virt-handler` crash-looping because `/dev/kvm` is missing (see Day 1) or slow image downloads.

4. **Look at what was added.**
   ```bash
   kubectl api-resources --api-group=kubevirt.io
   kubectl get crd | grep kubevirt
   kubectl -n kubevirt get kubevirt kubevirt -o jsonpath='{.status.observedKubeVirtVersion}{"\n"}{.status.phase}{"\n"}'
   kubectl get clusterroles | grep kubevirt.io
   ```
   You should see, roughly:
   ```text Expected output, roughly
   NAME                       SHORTNAMES     APIVERSION        NAMESPACED   KIND
   kubevirts                  kv,kvs         kubevirt.io/v1    true         KubeVirt
   virtualmachineinstances    vmi,vmis       kubevirt.io/v1    true         VirtualMachineInstance
   virtualmachines            vm,vms         kubevirt.io/v1    true         VirtualMachine
   ...
   v1.10.0
   Deployed
   kubevirt.io:admin   ...
   kubevirt.io:edit    ...
   kubevirt.io:view    ...
   ```
   The `APIVERSION` column is how you check API versions on *your* cluster rather than trusting a web page: VMs and VMIs are `kubevirt.io/v1`. The `grep crd` shows other groups too, such as `snapshot.kubevirt.io`, `clone.kubevirt.io`, `instancetype.kubevirt.io` and `migrations.kubevirt.io`; you'll use the first two in week 24. The three cluster roles are used on Day 4.

5. **Check virt-handler is happy and advertising KVM.**
   ```bash
   kubectl -n kubevirt logs ds/virt-handler --tail 20
   kubectl get node -o json | jq '.items[0].status.allocatable' | grep -i kubevirt
   ```
   The logs should have no repeated `error` lines (some `info` noise is normal). The second command should show roughly:
   ```text Expected output, roughly
     "devices.kubevirt.io/kvm": "1k",
     "devices.kubevirt.io/tun": "1k",
     "devices.kubevirt.io/vhost-net": "1k",
   ```
   These are the device plugin's resources. `1k` means "up to 1000 pods on this node may have one", which is a soft limit, not a count of hardware. If `kvm` shows `0`, virt-handler could not open `/dev/kvm`: go back to Day 1's host check. (If `jq` is missing, install it with the block below.)

   ```bash
   sudo dnf install -y jq
   ```

6. **Commit.**
   ```bash
   cd ~/k8s-lab
   git add clusters/lab-k3s/kubevirt && git commit -m "feat: kubevirt pinned manifests"
   ```

**Break/fix.** Step 2 above: apply the KubeVirt resource before the operator.

:::details Break/fix answer (try it first)
The API server reports that no match for kind `KubeVirt` exists in `kubevirt.io/v1`, because the CRD that defines it ships in the operator manifest. Apply the operator first, wait for `virt-operator` to roll out, then apply the resource.
:::

### Check yourself
:::details Why did applying the custom resource first fail?
The `KubeVirt` kind is defined by a CRD inside `kubevirt-operator.yaml`. Until that CRD exists, the API server has no idea what a `KubeVirt` object is, so it refuses it ("no matches for kind").
:::

:::details Why does the install use server-side apply?
Client-side apply stores the whole object in the `last-applied-configuration` annotation, which is limited to about 256 KB. KubeVirt's CRDs are larger, so it fails. Server-side apply tracks ownership in `managedFields` on the server instead.
:::

:::details What node resource does virt-handler advertise, and what uses it?
`devices.kubevirt.io/kvm` (plus `tun` and `vhost-net`). Launcher pods request it, which is how they, and only they, get `/dev/kvm` mounted.
:::

:::details How do you check which API version VirtualMachine uses on your cluster?
`kubectl api-resources --api-group=kubevirt.io` shows the APIVERSION column (`kubevirt.io/v1`). `kubectl explain vm` shows it too.
:::

### Extra reading (optional, not needed to finish today)
- [Installation - KubeVirt user guide](https://kubevirt.io/user-guide/cluster_admin/installation/), section "Installing KubeVirt on Kubernetes", to compare its steps with your pinned manifests.

Docs: kvinst kvupd kvrel

## Day 3: Hardware virtualisation and the emulation fallback
Goal: Boot a small test VM under KVM, then under software emulation, and measure why emulation is a last resort.

:::note
**Outside reading needed today: none.** Everything is on this page.
:::

### Learn (20 min)

#### The problem: what if there's no KVM?
Yesterday's install assumed the node has `/dev/kvm`. Some machines don't: a cloud VM without nested virtualisation, a CI runner, an old laptop. KubeVirt can still run VMs there by **emulating** the CPU in software. You need to know this exists, what it costs, and why you should almost never turn it on.

#### Two ways to run a guest's instructions
A guest operating system is just a stream of CPU instructions. There are two ways to run them:

- **KVM (hardware virtualisation).** The real CPU runs the guest's instructions directly, at nearly full speed. Only when the guest does something sensitive (touches a device, changes memory maps) does the CPU pause it and hand control to the host kernel, which lets QEMU handle it, and then the guest carries on. The CPU features VT-x/AMD-V exist to make those switches safe and fast.
- **TCG (Tiny Code Generator, software emulation).** QEMU reads each block of guest instructions, translates it into host instructions, and runs the translation. Nothing special is needed from the CPU, so it works anywhere, even on a different CPU architecture. But every instruction goes through a translator, so it is many times slower.

The analogy: KVM is a visitor who speaks your language and talks directly to you, with a supervisor stepping in only for sensitive topics. TCG is the same visitor talking through an interpreter who translates every sentence. The conversation still happens, just much more slowly.

```text Where the guest code runs
KVM:  guest instructions ──────────────► real CPU          (fast; kernel steps in for sensitive ops)
TCG:  guest instructions ─► QEMU translator ─► real CPU    (works anywhere; much slower)
```

#### How KubeVirt chooses
KubeVirt uses KVM by default and **refuses** to start a VM on a node without it (the launcher pod can't get the `devices.kubevirt.io/kvm` resource, so it never schedules). Emulation is only used if you turn it on for the whole cluster, in the `KubeVirt` resource:

```yaml The emulation switch, inside the KubeVirt resource
spec:
  configuration:
    developerConfiguration:      # "developer" is a hint: this is not for production
      useEmulation: true         # use software emulation (TCG) if /dev/kvm is not available
```

The KubeVirt docs present it as a fallback for when hardware virtualisation genuinely isn't available. Use it only then: performance is poor, and on a node that *should* have KVM it hides the real problem (VT-x turned off in the BIOS, a missing module) behind slow VMs.

#### A quick test object: a bare VMI
For today's experiment you skip the `VirtualMachine` and create a **VirtualMachineInstance** directly. It's like creating a bare pod instead of a Deployment: it runs once, and when you delete it, it's gone with nothing to restart it. Perfect for a throwaway test.

The disk comes from a **container disk**: a VM disk image packaged inside a container image, which the launcher pod pulls like any image. **CirrOS** is a tiny Linux made for exactly this kind of test, about 20 MB.

```yaml vmi-cirros.yaml (annotated)
apiVersion: kubevirt.io/v1
kind: VirtualMachineInstance     # a single running VM, no controller behind it
metadata:
  name: cirros
spec:
  domain:                        # "domain" = the virtual hardware (libvirt's word for a VM)
    devices:
      disks:
        - name: root             # a disk slot in the virtual machine...
          disk: {bus: virtio}    # ...attached as a fast paravirtual (virtio) disk
    resources:
      requests:
        memory: 128Mi            # guest memory; CirrOS is tiny
  volumes:
    - name: root                 # ...filled from this volume (same name links them)
      containerDisk:
        image: quay.io/kubevirt/cirros-container-disk-demo   # disk image shipped as a container image
```

`disks` and `volumes` are matched by name: the disk is the slot in the virtual hardware, the volume is where its data comes from. Week 23 explains this properly.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Hardware virtualisation | CPU features (VT-x, AMD-V) that let guest code run directly on the CPU |
| Emulation / TCG | QEMU translating guest instructions in software; works anywhere, slow |
| `useEmulation` | KubeVirt setting that allows TCG when `/dev/kvm` is missing |
| Container disk | A VM disk image shipped inside a container image |
| CirrOS | A tiny Linux distribution made for testing clouds |
| virtio | Paravirtual devices: virtual hardware designed to be fast in a VM |

### Do
1. **Boot the test VMI under KVM and time it.** Save the annotated file above (comments optional) as `/tmp/vmi-cirros.yaml`, then:
   ```bash
   kubectl apply -f /tmp/vmi-cirros.yaml
   kubectl wait vmi cirros --for condition=Ready --timeout=5m
   kubectl get vmi cirros -o wide
   kubectl get pods -l kubevirt.io=virt-launcher
   ```
   You should see:
   ```text Expected output, roughly
   virtualmachineinstance.kubevirt.io/cirros condition met
   NAME     AGE   PHASE     IP           NODENAME   READY   LIVE-MIGRATABLE   PAUSED
   cirros   40s   Running   10.42.0.57   rocky      True    True
   NAME                         READY   STATUS    RESTARTS   AGE
   virt-launcher-cirros-x7k2m   3/3     Running   0          40s
   ```
   How to read it: the VMI is `Running` and has a pod IP from `10.42.0.0/16`. Its launcher pod is named after it. `3/3` means the pod has several containers (you'll look inside on week 23 Day 4). If the VMI stays in `Scheduling`, describing the launcher pod (`kubectl describe pod virt-launcher-cirros-...`) usually says why in Events.

   `Ready` means the VM process is running, not that the guest OS finished booting. To time the actual boot, watch the guest's serial output, which KubeVirt copies into a container called `guest-console-log` in the launcher pod (in recent versions; if your version has no such container, skip the timing and compare by eye with `virtctl console` tomorrow):
   ```bash
   POD=$(kubectl get pod -l kubevirt.io=virt-launcher -o name | head -1)
   kubectl get $POD -o jsonpath='{.spec.containers[*].name}{"\n"}'
   kubectl logs $POD -c guest-console-log | tail -5
   ```
   You should see the container names (something like `compute volumeroot guest-console-log`) and, at the end of the log, the CirrOS login prompt, roughly `cirros login:`. You'll time it properly in steps 3 and 4.

2. **Prove it's using KVM.** On the host, find the QEMU process and look at its accelerator argument:
   ```bash
   ps -eo args | grep -m1 '[q]emu-kvm' | grep -oE '(-accel [a-z]+|accel=[a-z]+)'
   ```
   You should see `-accel kvm` (or `accel=kvm` with older QEMU builds). The `[q]` trick stops `grep` finding itself. The binary is called `qemu-kvm` on Red Hat family systems even when it emulates, so the argument, not the name, is the proof.

3. **Delete it, turn on emulation, and boot it again, timing the boot.**
   ```bash
   kubectl delete vmi cirros
   kubectl -n kubevirt patch kubevirt kubevirt --type=merge \
     -p '{"spec":{"configuration":{"developerConfiguration":{"useEmulation":true}}}}'
   kubectl apply -f /tmp/vmi-cirros.yaml
   kubectl wait vmi cirros --for condition=Ready --timeout=10m
   POD=$(kubectl get pod -l kubevirt.io=virt-launcher -o name | head -1)
   time (until kubectl logs $POD -c guest-console-log 2>/dev/null | grep -q 'login:'; do sleep 2; done)
   ps -eo args | grep -m1 '[q]emu-kvm' | grep -oE '(-accel [a-z]+|accel=[a-z]+)'
   ```
   You should see the `real` time of the loop (for example `real 1m35s`) and the accelerator now `-accel tcg`. Step 4 runs the same loop with emulation off, for comparison; under KVM CirrOS typically reaches the login prompt in well under half a minute. Write the time down; it goes in your notes in step 5.

   Why delete and recreate? The setting is read when a VM starts. Running VMIs keep whatever they started with.

4. **Turn emulation off again and confirm it's gone.**
   ```bash
   kubectl delete vmi cirros
   kubectl -n kubevirt patch kubevirt kubevirt --type=json \
     -p '[{"op":"remove","path":"/spec/configuration/developerConfiguration/useEmulation"}]'
   kubectl -n kubevirt get kubevirt kubevirt -o jsonpath='{.spec.configuration}{"\n"}'
   ```
   You should see a configuration with no `useEmulation` in it, for example `{"developerConfiguration":{"featureGates":[]}}`. The JSON patch `remove` operation deletes a field, which a merge patch can't do cleanly. If it says `the server rejected our request ... path ... does not exist`, the field was already gone: fine. Now boot the VMI once more under KVM, time it the same way, and delete it:

   ```bash
   kubectl apply -f /tmp/vmi-cirros.yaml
   kubectl wait vmi cirros --for condition=Ready --timeout=5m
   POD=$(kubectl get pod -l kubevirt.io=virt-launcher -o name | head -1)
   time (until kubectl logs $POD -c guest-console-log 2>/dev/null | grep -q 'login:'; do sleep 2; done)
   kubectl delete vmi cirros
   ```

5. **Write down when emulation is acceptable.** In `notes/week-22.md` write: the two boot times, and when you'd use emulation (a laptop VM with no nested virtualisation, a CI runner that can't have KVM) and why not otherwise (slow, and it hides a misconfigured node).

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add notes && git commit -m "notes: kvm versus emulation timings"
   ```

**Break/fix.** Turn on `useEmulation` and boot the CirrOS VMI again; compare boot times (steps 3 and 4).

:::details Break/fix answer (try it first)
Boot is much slower, because QEMU translates every block of guest instructions in software instead of letting the CPU run them. The accelerator argument changes from `kvm` to `tcg`. Turn emulation off again and delete and recreate the VMI so it picks up KVM, since a running VM keeps the accelerator it started with.
:::

### Check yourself
:::details What does TCG do that KVM leaves to the hardware?
TCG translates every guest instruction into host instructions in software. With KVM the CPU executes guest instructions directly, and the kernel only steps in for sensitive operations.
:::

:::details How did you prove which accelerator QEMU was using?
By reading the QEMU process's command line on the host and finding `-accel kvm` or `-accel tcg` (or `accel=` in older builds). The binary name `qemu-kvm` doesn't prove anything.
:::

:::details Why is leaving emulation on "just in case" a bad idea on a real cluster?
If a node loses KVM (BIOS setting, missing module), VMs quietly start under emulation, run very slowly, and nobody sees the real problem. With emulation off, the launcher pod fails to schedule and the problem is obvious.
:::

:::details Does changing `useEmulation` affect VMs that are already running?
No. The accelerator is chosen when the VM starts. Running VMs keep theirs until they are stopped and started again.
:::

### Extra reading (optional, not needed to finish today)
- [Installation - KubeVirt user guide](https://kubevirt.io/user-guide/cluster_admin/installation/), section "Validate Hardware Virtualization Support", shows where emulation fits.

Docs: kvinst kvvmi

## Day 4: Install virtctl and explore the API
Goal: Install `virtctl` at the cluster's version, learn its main commands, and explore the VM API with `kubectl explain`.

:::note
**Outside reading needed today: none.** Everything is on this page.
:::

### Learn (20 min)

#### The problem: things kubectl can't do
`kubectl` can create, list, edit and delete VM objects, because they are ordinary API objects. But a VM has needs a container doesn't. You want to see its screen, type at its serial console while it boots, SSH into it, or press its power button. `kubectl exec` is no use: it runs a command in the *launcher pod's* container, not inside the guest OS, which is a separate computer with its own kernel.

#### virtctl: the VM remote control
**`virtctl`** is KubeVirt's command-line tool. It talks to the same API server as kubectl, using your same kubeconfig and context, but it knows about the extra "doors" that virt-api adds to VM objects. These doors are called **subresources**, like `pods/log` or `pods/exec` for pods. For VMs they include `console`, `vnc`, `portforward`, `start`, `stop` and `restart`.

```text How "virtctl console fedora1" reaches the guest
your terminal ── virtctl ── API server ── virt-api ── virt-handler (on the node)
                                                          └─ launcher pod ── QEMU serial port ── guest
```

Nothing is exposed on the network for this: everything goes through the API server with your normal credentials and RBAC.

| Command | What it does |
|---|---|
| `virtctl start/stop/restart <vm>` | Power the VM on, off, or off-and-on |
| `virtctl console <vm>` | Attach to the serial console (text). Leave with `Ctrl+]` |
| `virtctl vnc <vm>` | Open the graphical screen in a VNC viewer |
| `virtctl ssh user@vm/<vm>` | SSH into the guest, tunnelled through the API server |
| `virtctl scp` | Copy files the same way |
| `virtctl port-forward` | Forward a local port to a port in the guest |
| `virtctl expose` | Create a Service for a VM (week 25) |
| `virtctl migrate` | Move a running VM to another node (week 26) |
| `virtctl guestosinfo` | Ask the guest agent about the OS (week 23) |

Most commands take `-n <namespace>`, just like kubectl.

#### Match the versions
`virtctl` is published with each KubeVirt release, and you should use the same version as the cluster. An older or newer client may send requests the server doesn't understand, or miss newer features. `virtctl version` prints both the client and server versions so you can compare.

#### Who may use the VM doors: RBAC
Because consoles and SSH go through the API, Kubernetes RBAC decides who may use them. KubeVirt ships three ClusterRoles, which you bind in a namespace with a RoleBinding, exactly as you did with the built-in roles in phase 2:

| ClusterRole | Allows |
|---|---|
| `kubevirt.io:view` | Read VMs and VMIs |
| `kubevirt.io:edit` | Create, change and delete VMs, plus console, VNC, port-forward, start/stop |
| `kubevirt.io:admin` | Everything in edit, plus more admin actions in the namespace |

These roles are also aggregated into the built-in `view`, `edit` and `admin` roles, so someone with plain `edit` in a namespace can usually manage VMs there too.

#### Reading the API from the cluster itself
`kubectl explain` reads the schema from the CRDs installed on *your* cluster, so it is the most trustworthy reference for your exact version. `kubectl explain vm.spec.runStrategy` prints the field's description. Add `--recursive` to see the whole tree of field names.

#### Words you just met
| Word | Plain meaning |
|---|---|
| virtctl | KubeVirt's CLI for VM-specific actions |
| Subresource | An extra endpoint on an object, such as `console` or `vnc` on a VMI |
| Serial console | A text-only terminal wired to the VM's virtual serial port |
| VNC | A protocol for viewing and controlling a remote screen |
| Aggregated role | A ClusterRole whose rules are automatically merged into another |

### Do
1. **Install virtctl at the cluster's version.**
   ```bash
   KV_VERSION=$(cat ~/k8s-lab/clusters/lab-k3s/kubevirt/VERSION); echo $KV_VERSION
   curl -L -o /tmp/virtctl https://github.com/kubevirt/kubevirt/releases/download/${KV_VERSION}/virtctl-${KV_VERSION}-linux-amd64
   mkdir -p ~/.local/bin
   install -m 0755 /tmp/virtctl ~/.local/bin/virtctl
   virtctl version
   echo 'source <(virtctl completion bash)' >> ~/.bashrc && source ~/.bashrc
   ```
   You should see roughly:
   ```text Expected output, roughly
   Client Version: version.Info{GitVersion:"v1.10.0", GitCommit:"...", GoVersion:"go1.2x", Platform:"linux/amd64"}
   Server Version: version.Info{GitVersion:"v1.10.0", GitCommit:"...", ...}
   ```
   The two `GitVersion` values must match. If you get `virtctl: command not found`, `~/.local/bin` is not on your `PATH`: log out and back in (Rocky adds it at login if the folder exists), or add `export PATH=$HOME/.local/bin:$PATH` to `~/.bashrc`. If the file is tiny and running it says `syntax error`, the download URL was wrong; check `KV_VERSION`.

2. **Use the serial console.** Boot the CirrOS VMI from Day 3 again and attach:
   ```bash
   kubectl apply -f /tmp/vmi-cirros.yaml
   kubectl wait vmi cirros --for condition=Ready --timeout=5m
   virtctl console cirros
   ```
   You should see `Successfully connected to cirros console. The escape sequence is ^]`. Press Enter if the screen is blank. The CirrOS banner tells you the login, roughly `login as 'cirros' user. default password: 'gocubsgo'`. Log in and run:
   ```bash
   uname -a
   ip a
   ```
   You are now *inside the guest*: its own kernel (from `uname`) and its own `eth0` with a private address (week 25 explains why it isn't the pod IP). Leave the console with `Ctrl+]` (hold Ctrl, press the right square bracket). The VM keeps running when you leave; that's just closing the window. Then delete it:

   ```bash
   kubectl delete vmi cirros
   ```

   If `virtctl console` hangs with no output, the guest may still be booting; wait and press Enter. If it fails with `Forbidden`, your kubeconfig user lacks the console subresource permission (unlikely as cluster admin).

3. **Explore the API.** Save anything useful into `notes/kubevirt-arch.md`:
   ```bash
   kubectl explain vm.spec --recursive | head -40
   kubectl explain vm.spec.runStrategy
   kubectl explain vm.spec.template.spec.domain.devices.interfaces
   virtctl help
   ```
   `explain vm.spec.runStrategy` prints a description listing values like `Always`, `RerunOnFailure`, `Manual`, `Halted` and `Once` (week 23 Day 2 uses them). The top of each `explain` output shows `GROUP: kubevirt.io` and `VERSION: v1`: another way to confirm the API version.

4. **Give a ServiceAccount the edit role and check what it can do.** This creates the `vms` namespace the rest of the phase uses.
   ```bash
   kubectl create namespace vms
   kubectl -n vms create serviceaccount vm-user
   kubectl -n vms create rolebinding vm-user-edit --clusterrole=kubevirt.io:edit --serviceaccount=vms:vm-user
   kubectl auth can-i create virtualmachines -n vms --as=system:serviceaccount:vms:vm-user
   kubectl auth can-i get virtualmachineinstances --subresource=console -n vms --as=system:serviceaccount:vms:vm-user
   kubectl auth can-i create virtualmachines -n default --as=system:serviceaccount:vms:vm-user
   ```
   You should see `yes`, `yes`, `no`. Read it: the RoleBinding grants the edit role only in `vms`, which includes the `console` subresource; in `default` the account has nothing. Note the console permission is a `get` on the subresource `virtualmachineinstances/console`.

5. **Break it on purpose: a version mismatch.** Download an older virtctl to a different name and compare:
   ```bash
   curl -L -o /tmp/virtctl-old https://github.com/kubevirt/kubevirt/releases/download/v1.8.0/virtctl-v1.8.0-linux-amd64
   chmod +x /tmp/virtctl-old
   /tmp/virtctl-old version
   ```
   You should see the client `GitVersion` differ from the server's. Depending on the versions, newer commands or flags may be missing (`/tmp/virtctl-old help` lists what that client knows) and some subcommands may fail against the newer server. Whether it prints an explicit warning varies by version, so don't rely on one: compare the two lines yourself. Delete it afterwards (`rm /tmp/virtctl-old`). If the `v1.8.0` download fails, pick any older tag from the KubeVirt releases page.

6. **Commit.** Keep the `vms` namespace: the rest of the phase uses it.
   ```bash
   cd ~/k8s-lab && git add notes && git commit -m "notes: virtctl and kubevirt api"
   ```

**Break/fix.** Step 5 above: run an older `virtctl` against the cluster.

:::details Break/fix answer (try it first)
`virtctl version` shows a client version different from the server version. Commands and flags added after the old release are missing, and some subcommands can fail against the newer API. Always use the binary from the same release as the cluster, which is why the install reads `VERSION` from the repo.
:::

### Check yourself
:::details Name four things virtctl does that kubectl alone can't.
Serial console, VNC, SSH/SCP through the API, port-forwarding into the guest, start/stop/restart, migrate, expose, guest agent queries. Any four.
:::

:::details Which KubeVirt cluster role would you give someone who should run VMs and use their consoles?
`kubevirt.io:edit`, bound with a RoleBinding in their namespace.
:::

:::details Where does the `kubevirt.io:edit` role come from?
It is installed by the KubeVirt operator as part of the install (you saw it with `kubectl get clusterroles | grep kubevirt.io` on Day 2).
:::

:::details Why doesn't `kubectl exec` into the launcher pod give you a shell in the guest?
`exec` runs a process in the launcher pod's container, on the host's kernel. The guest is a separate computer inside QEMU with its own kernel. You reach it through its console, VNC or network, which is what virtctl provides.
:::

### Extra reading (optional, not needed to finish today)
- [virtctl client tool](https://kubevirt.io/user-guide/user_workloads/virtctl_client_tool/) in the user guide, including installing it as a kubectl plugin with krew.

Docs: virtctl kvaccess rbac

## Day 5: KubeVirt configuration in git, upgrades and removal
Goal: Keep the KubeVirt resource's configuration in git, enable the feature gates later weeks need, and practise a full uninstall and reinstall.

:::note
**Outside reading needed today: one short page.** Step 3 asks you to write an upgrade plan for your version. Read the "Updating KubeVirt" part of the [Updating and deletion](https://kubevirt.io/user-guide/cluster_admin/updating_and_deletion/) page in the KubeVirt user guide (about 10 minutes), because the supported upgrade paths can change between releases and this page can't promise them for your version. Everything else is on this page.
:::

### Learn (20 min)

#### The problem: settings that drift
On Day 3 you changed KubeVirt's behaviour with `kubectl patch`. That worked, but the change lived only in the cluster. Rebuild the cluster and it's gone, and nobody can see from the repo what the cluster is configured to do. This is the same lesson as week 1's `kubectl scale`: **the file in git is the truth**.

#### Where KubeVirt's settings live
All cluster-wide KubeVirt settings go in the one `KubeVirt` resource, under `spec.configuration`. That includes feature gates, emulation, migration limits, default CPU model, and more. So the fix is simple: keep your own edited copy of `kubevirt-cr.yaml` in the repo and apply that.

#### Feature gates: switches for unfinished features
New KubeVirt features often start behind a **feature gate**: a named switch that is off by default, so you only get the feature if you ask. When a feature matures it is "graduated" and switched on for everyone, and the gate is later removed. You list gates by name:

```yaml clusters/lab-k3s/kubevirt/kubevirt-cr.yaml (annotated)
apiVersion: kubevirt.io/v1
kind: KubeVirt
metadata:
  name: kubevirt
  namespace: kubevirt
spec:
  certificateRotateStrategy: {}
  configuration:
    developerConfiguration:
      featureGates:            # a list of names; each one switches a feature on
        - Snapshot             # VM snapshots, restores and clones (week 24)
        - ExpandDisks          # let a VM's disk grow when its PVC grows (week 24 tries this)
  customizeComponents: {}      # note the spelling: "customize" with a z
  imagePullPolicy: IfNotPresent
  workloadUpdateStrategy: {}   # how running VMs are handled on upgrade (see below)
```

Two honest warnings about gates:
- Gate names are plain strings. The API server does not check the spelling, so a typo is silently ignored and the feature stays off. You'll prove that in step 5.
- Gates change between releases. A gate may have graduated by the version you install (then listing it does nothing, and recent versions log or return a warning saying so), or a new one may be needed. The user guide has a feature-gate list per release; when in doubt, check it for your version.

#### Upgrades
To upgrade KubeVirt you apply the operator manifest of the new version. The operator then replaces virt-api, virt-controller and virt-handler one by one. Running VMs are **not** touched by default: their launcher pods keep the old version until the VM is restarted. `workloadUpdateStrategy` can ask the operator to update them for you, by live-migrating them (`LiveMigrate`, needs more than one node) or by evicting them (`Evict`, which restarts the VM). KubeVirt documents which upgrade paths are supported (typically one minor version at a time); that's the reading for today.

#### Removal: work order first, contractor second
To remove KubeVirt cleanly, delete the `KubeVirt` resource first and **wait**: the operator sees the work order torn up and removes everything it built. Only then delete the operator manifest. If you delete the operator first, nobody is left to clean up, and you have orphaned components and webhooks that can block other API calls.

By default KubeVirt also refuses to uninstall while VMs or VMIs still exist, so it never deletes running workloads by accident (`spec.uninstallStrategy`, default `BlockUninstallIfWorkloadsExist`). Delete your VMs first.

#### Words you just met
| Word | Plain meaning |
|---|---|
| `spec.configuration` | Where all cluster-wide KubeVirt settings live |
| Feature gate | A named switch that turns on a feature that is not yet on by default |
| Graduated (GA) | A feature that is now always on; its gate is no longer needed |
| `workloadUpdateStrategy` | Whether and how running VMs get the new launcher version on upgrade |
| `uninstallStrategy` | Whether KubeVirt refuses to uninstall while workloads exist |

### Do
1. **Put your configuration in git.** Edit `clusters/lab-k3s/kubevirt/kubevirt-cr.yaml` so its `featureGates` list contains `Snapshot` and `ExpandDisks`, as in the annotated file above. Keep every other field the downloaded file had for your version; the example only shows the shape. Apply it and check:
   ```bash
   cd ~/k8s-lab
   kubectl apply --server-side -f clusters/lab-k3s/kubevirt/kubevirt-cr.yaml
   kubectl -n kubevirt get kubevirt kubevirt -o jsonpath='{.spec.configuration.developerConfiguration}{"\n"}'
   ```
   You should see `kubevirt.kubevirt.io/kubevirt serverside-applied` and then `{"featureGates":["Snapshot","ExpandDisks"]}`. If the apply prints a `Warning:` line saying a gate is deprecated or graduated, that feature is already on in your version: remove it from the list and re-apply, and note it in `notes/week-22.md`.

   If you see a **conflict** error mentioning `kubectl-patch` or another manager: that's server-side apply telling you someone else (your Day 3 patch) owns a field. Re-run with `--force-conflicts` to make your file the owner.

2. **Write the install and uninstall scripts.**
   ```bash clusters/lab-k3s/kubevirt/install.sh
   #!/usr/bin/env bash
   set -euo pipefail
   cd "$(dirname "$0")"                    # run from this folder wherever you call it from
   echo "Installing KubeVirt $(cat VERSION)"
   kubectl apply --server-side -f kubevirt-operator.yaml
   kubectl -n kubevirt rollout status deploy/virt-operator --timeout=5m
   kubectl apply --server-side --force-conflicts -f kubevirt-cr.yaml
   kubectl -n kubevirt wait kv kubevirt --for condition=Available --timeout=15m
   ```
   ```bash clusters/lab-k3s/kubevirt/uninstall.sh
   #!/usr/bin/env bash
   set -euo pipefail
   cd "$(dirname "$0")"
   # 1. the work order first, and wait for the operator to remove its components
   kubectl -n kubevirt delete kubevirt kubevirt --wait=true --timeout=10m
   # 2. then the operator, CRDs and namespace
   kubectl delete -f kubevirt-operator.yaml --wait=true --ignore-not-found
   ```
   Make them executable:

   ```bash
   chmod +x clusters/lab-k3s/kubevirt/*.sh
   ```

   `set -euo pipefail` makes the script stop at the first failing command instead of carrying on blindly.

3. **Write your upgrade plan.** Read the outside page named at the top. In `notes/week-22.md` write: your current version, the next version you'd go to, what you'd check first (release notes, the support matrix for your K3s version, whether your feature gates still exist), and the steps (download new manifests into the repo, update `VERSION`, run `install.sh`, check `observedKubeVirtVersion`).

4. **Practise removal and reinstall from the repo, timing it.** First make sure no VMs or VMIs exist, or the uninstall blocks:
   ```bash
   kubectl get vm,vmi -A
   time clusters/lab-k3s/kubevirt/uninstall.sh
   kubectl get ns kubevirt; kubectl get crd | grep -c kubevirt
   time clusters/lab-k3s/kubevirt/install.sh
   ```
   `get vm,vmi -A` should print `No resources found`. The uninstall takes a minute or two and ends with lines like `namespace "kubevirt" deleted` and `customresourcedefinition... deleted`. Then `get ns kubevirt` says `NotFound` and the CRD count is `0`. The install ends with `condition met`. Write both times in your notes.

   If the delete of the `kubevirt` resource hangs, a VM still exists: `kubectl get vmi -A`, delete it, and the uninstall continues. If you had deleted the operator first by mistake, re-apply the operator manifest; it can then finish the clean-up.

5. **Break it on purpose: a typo'd feature gate.** Add `Snapshott` (two t's) to the list, apply, and look:
   ```bash
   kubectl apply --server-side --force-conflicts -f clusters/lab-k3s/kubevirt/kubevirt-cr.yaml
   kubectl -n kubevirt get kubevirt kubevirt -o jsonpath='{.spec.configuration.developerConfiguration.featureGates}{"\n"}'
   kubectl -n kubevirt logs deploy/virt-controller --tail 50 | grep -i -E 'gate|snapshott'
   ```
   You should see the apply succeed and the typo sitting happily in the list, for example `["Snapshot","ExpandDisks","Snapshott"]`. The logs probably say nothing about it. That is the lesson: **nothing validates gate names**, so a misspelt gate simply means the feature is off. Remove the typo and re-apply.

6. **Commit.**
   ```bash
   git add clusters/lab-k3s/kubevirt notes && git commit -m "feat: kubevirt config and install scripts"
   ```

**Break/fix.** Step 5 above: a typo'd feature gate.

:::details Break/fix answer (try it first)
The API server accepts it, because gates are free-form strings, and nothing happens: the feature stays off with no error. Look at the gate list in the live object and compare the spelling with the feature gate list for your version:

```bash
kubectl -n kubevirt get kubevirt kubevirt -o yaml
```

Then fix it in git and re-apply.
:::

### Check yourself
:::details Why must the KubeVirt resource be deleted before the operator?
The operator is what removes the components when the resource disappears. Delete the operator first and nothing is left to clean up the Deployments, DaemonSet, webhooks and certificates.
:::

:::details Which feature gate will week 24 need, and how do you confirm it's on?
`Snapshot` (for snapshots, restores and clones). Confirm with:

```bash
kubectl -n kubevirt get kubevirt kubevirt -o jsonpath='{.spec.configuration.developerConfiguration.featureGates}'
```

Also check the gate list for your version in case it has graduated.
:::

:::details What happens to running VMs when you upgrade the operator without a workload update strategy?
They keep running on the old launcher version. They only get the new one when they are restarted (or migrated, if you set `LiveMigrate`).
:::

:::details Why did uninstall refuse while a VM existed?
The default `uninstallStrategy` is `BlockUninstallIfWorkloadsExist`, which protects running workloads from being deleted along with KubeVirt.
:::

### Extra reading (optional, not needed to finish today)
- [Activating feature gates](https://kubevirt.io/user-guide/cluster_admin/activating_feature_gates/) in the user guide.

Docs: kvupd kvgates kvinst

## Day 6 (weekend): Rebuild and review
Goal: Rebuild the KubeVirt install from scratch, write the phase plan, and merge. Allow about 3 hours.

:::note
**Outside reading needed today: none.** Today reuses everything from the week.
:::

### Learn (10 min)

#### Why rebuild from a clean clone
Your scripts worked on Day 5, but they ran in a folder that might contain files you never committed (a forgotten `VERSION`, a manifest downloaded to the wrong place). A clean `git clone` into a new folder has *only* what is in git. If the install works from there, your install really is code. The first thing that fails is a hidden dependency, and finding it now is much cheaper than finding it during a rebuild in week 30.

#### The phase 6 gate
Every week this phase builds part of one goal:

> "A VM with an imported root disk and a data disk, reachable by name through a Service from a normal pod, defined entirely in git manifests, and recoverable after you delete and recreate it."

Break it into pieces and you can see the plan:

| Gate piece | Plain meaning | Week |
|---|---|---|
| A VM defined in git | A `VirtualMachine` manifest you can apply | 23 |
| Imported root disk | A real OS disk image copied into a PVC | 24 |
| A data disk | A second disk for data | 24 |
| Recoverable after delete and recreate | The disks survive deleting the VM object | 24 |
| Reachable by name through a Service | A Service in front of the VM, used from a pod | 25 |

#### The whole path, one more time
Practise saying this without notes, because you will write it down in step 4: you `kubectl apply` a VirtualMachine; virt-api validates it; virt-controller creates a VMI from it, then a virt-launcher pod for that VMI, requesting `devices.kubevirt.io/kvm`; the scheduler puts the pod on a node; virt-handler on that node tells the launcher to start; the launcher starts libvirt, which starts QEMU with `-accel kvm`; the guest boots.

### Do
1. **Rebuild from a clean clone.** Push your branch first so the clone has it:
   ```bash
   cd ~/k8s-lab && git push -u origin phase-06/week-22-kubevirt-install
   rm -rf /tmp/k8s-lab-check
   git clone -b phase-06/week-22-kubevirt-install "$(git remote get-url origin)" /tmp/k8s-lab-check
   kubectl get vm,vmi -A
   time /tmp/k8s-lab-check/clusters/lab-k3s/kubevirt/uninstall.sh
   time /tmp/k8s-lab-check/clusters/lab-k3s/kubevirt/install.sh
   kubectl -n kubevirt get kubevirt kubevirt -o jsonpath='{.status.observedKubeVirtVersion} {.spec.configuration.developerConfiguration.featureGates}{"\n"}'
   ```
   You should see the version and your gates, for example `v1.10.0 ["Snapshot","ExpandDisks"]`. If a script fails with `No such file or directory` or `Permission denied`, a file or its executable bit was never committed: fix it in `~/k8s-lab`, commit, push, and repeat from the `rm -rf`. (`git` records the executable bit; `chmod +x` then `git add` again if needed.)

2. **Boot the CirrOS VMI one last time.**
   ```bash
   kubectl apply -f /tmp/vmi-cirros.yaml
   kubectl wait vmi cirros --for condition=Ready --timeout=5m
   virtctl console cirros
   ```
   Log in (`cirros` / `gocubsgo`), run `uname -r`, leave with `Ctrl+]`, then delete the VMI:

   ```bash
   kubectl delete vmi cirros
   ```

   If `/tmp/vmi-cirros.yaml` has gone (the host rebooted), recreate it from Day 3.

3. **Write the phase plan.** In `notes/phase-06.md`, copy the gate table above and add a column "file in the repo" with where each piece will live: for example `apps/vms/rocky1/vm.yaml`, `apps/vms/rocky1/root-dv.yaml`, `apps/vms/rocky1/data-dv.yaml`, `apps/vms/rocky1/service.yaml`.

4. **Explain the path in your own words.** Finish `notes/kubevirt-arch.md` with one paragraph describing what happens between `kubectl apply -f vm.yaml` and a running QEMU process, without looking at the Learn section. Then compare with it and fix anything you missed.

5. **Write up, commit, push and merge.**
   ```bash
   cd ~/k8s-lab
   git add . && git commit -m "notes: week 22 kubevirt install" && git push
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```
   `gh pr create` prints the pull request URL; `gh pr merge` merges it. If `gh` asks you to log in, run `gh auth login` first. Delete the check clone: `rm -rf /tmp/k8s-lab-check`.

**Break/fix.** Run the install from a clean clone and time it (step 1); the first failure is your hidden dependency.

:::details Break/fix answer (try it first)
A missing file or variable means something was not committed, for example the `VERSION` file, or a script without its executable bit. Commit it and rerun until the install runs from a clean clone alone.
:::

### Check yourself
:::details Can you install KubeVirt on a fresh K3s from the repo alone, and how long does it take?
You should be able to: `clusters/lab-k3s/kubevirt/install.sh` from a clean clone. Typically a few minutes, most of it downloading images. Your own time is in your notes.
:::

:::details Which component would you look at first if a VMI stayed in `Scheduling`?
The virt-launcher pod: `kubectl describe pod virt-launcher-<name>-...` and its Events. `Scheduling` means the pod hasn't been placed, so it's a normal scheduler problem (not enough memory, or no node offering `devices.kubevirt.io/kvm`).
:::

:::details What would change on a host without hardware virtualisation?
virt-handler would advertise no `devices.kubevirt.io/kvm`, launcher pods would not schedule, and VMs would stay in `Scheduling`, unless you enable `useEmulation`, in which case VMs run under TCG, much more slowly.
:::

Docs: kvinst kvarch
