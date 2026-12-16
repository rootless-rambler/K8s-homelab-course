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
Phase 6 runs on lab-k3s, which is K3s installed directly on the Rocky host, so VMs use the host's KVM without nesting. Week 26 goes back to lab-kubeadm for live migration, where you'll need nested virtualisation.

KubeVirt v1.10.0 (18 November 2026) was the latest release when this page was written. Newer releases may be out by the time you read this: check the current stable version and the support matrix against your K3s version before installing, and use that version everywhere this page says `KV_VERSION`.

### What you'll have by Sunday
- KubeVirt installed on lab-k3s from manifests pinned in `clusters/lab-k3s/kubevirt/`, with the configuration in the KubeVirt custom resource in git.
- `virtctl` installed at the same version as the cluster.
- `notes/kubevirt-arch.md`: what each component does and which pod runs it.

## Day 1: How KubeVirt works, and checking the host
Goal: Know each KubeVirt component and what it needs from the node, and prove the Rocky host can provide it.

### Learn (30 min)
- KubeVirt adds VM types to the Kubernetes API through custom resources. A `VirtualMachine` (VM) is the desired, long-lived definition, like a Deployment. A `VirtualMachineInstance` (VMI) is one running VM, like a pod; a VM creates and deletes VMIs according to its `runStrategy`.
- Each VMI runs inside a normal pod called `virt-launcher`, which contains libvirt and QEMU. To the scheduler, a VM is a pod with resource requests, so node selectors, taints, affinity, Services and NetworkPolicies all apply.
- The components: `virt-operator` installs and upgrades the rest; `virt-api` validates and serves the VM APIs and subresources (console, VNC, port forwarding); `virt-controller` turns VMIs into launcher pods and handles migrations; `virt-handler` is a DaemonSet on each node that talks to the launcher pods and sets up the VM on that node.
- The node needs hardware virtualisation (Intel VT-x or AMD-V) exposed as `/dev/kvm`, plus `/dev/vhost-net` and `/dev/net/tun` for networking. `virt-host-validate qemu`, from the libvirt client tools you installed in week 8, checks these.
- On SELinux hosts, KubeVirt needs the `container-selinux` package at a minimum version documented in the KubeVirt repository. Rocky ships it; check the version rather than assuming.
- **How to learn this:**
  - **Anchor:** A VM is a Pod: VirtualMachine makes a VMI, a VMI lives in a `virt-launcher` pod, and `virt-handler` runs per node.
  - **Inspect or break:** `virt-host-validate qemu`, `ls -l /dev/kvm`, and the same `ls` from an ordinary pod.
  - **Recall:** Draw the components and say which run as Deployments and which as a DaemonSet.
  - **Log and link:** Log host-check surprises in `notes/mistakes.md`. Day 2 installs the operator.
- **Tutorial (optional):** [Architecture - KubeVirt user guide](https://kubevirt.io/user-guide/architecture/architecture/). Go to: Stack. Why: gives the project's diagram of the KubeVirt components, to check your own notes. About 10 min.

### Do
1. Start the branch on lab-k3s and check the K3s version against the KubeVirt support matrix:
   ```bash
   kubectl config use-context lab-k3s
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-06/week-22-kubevirt-install
   kubectl version
   curl -s https://storage.googleapis.com/kubevirt-prow/release/kubevirt/kubevirt/stable.txt; echo
   ```
2. Check the host's virtualisation support:
   ```bash
   sudo virt-host-validate qemu
   grep -Ec '(vmx|svm)' /proc/cpuinfo
   lsmod | grep -E 'kvm|vhost'
   ls -l /dev/kvm /dev/vhost-net /dev/net/tun
   rpm -q container-selinux k3s-selinux
   ```
   Every line of `virt-host-validate` that matters for KVM should say PASS. A WARN about IOMMU only matters for device passthrough.
3. Free some memory for VMs: lab-kubeadm's VMs use most of the host's RAM. Shut them down cleanly (they keep their state and you'll start them again in week 26):
   ```bash
   for vm in worker2 worker1 cp3 cp2 cp1 lb1; do sudo virsh shutdown $vm 2>/dev/null; done
   sudo virsh list --all
   free -g
   ```
   If you're short of memory, set lab-kubeadm's VMs not to autostart: `sudo virsh autostart --disable <vm>`.
4. Read the KubeVirt architecture document and draw the components in `notes/kubevirt-arch.md`: which run as Deployments, which as a DaemonSet, and which pod a VM's QEMU process lives in.
5. Look from an ordinary pod: `kubectl run vhv --rm -it --restart=Never --image=registry.access.redhat.com/ubi10/ubi -- ls -l /dev/kvm`. The device isn't there. Note why: only `virt-handler` and the launcher pods are given access to it.
6. Commit: `git add notes && git commit -m "notes: kubevirt architecture and host check"`.

**Break/fix.** Run `ls -l /dev/kvm` from an ordinary pod (step 5) and explain the result.

:::details Break/fix answer (try it first)
The device does not exist in an ordinary pod. Only virt-handler and the launcher pods are given it through the KubeVirt device plugin, so nothing else can reach KVM.
:::

### Check yourself
- What's the relationship between a VM, a VMI and a `virt-launcher` pod?
- Which component runs on every node, and why does it need to?
- Which three device files does a node need for KVM VMs with networking?

Docs: kvinst kvarch kv

## Day 2: Install the operator and the KubeVirt resource
Goal: Install KubeVirt from manifests pinned in git, wait for it to report Available, and understand what the operator created.

### Learn (20 min)
- KubeVirt is installed in two steps: the operator manifest (CRDs, RBAC, the `virt-operator` Deployment) and then a `KubeVirt` custom resource, which tells the operator to deploy the rest. The resource is also where cluster-wide KubeVirt configuration lives.
- The docs install with `kubectl apply --server-side`, because the CRDs are too large for the annotation that client-side apply adds.
- The resource reports progress through conditions. `kubectl wait kv kubevirt --for condition=Available` blocks until the install is done.
- Pinning the manifests in git (rather than always applying "latest") means a rebuild in week 30 gives you the same version you tested.
- **How to learn this:**
  - **Anchor:** Two steps: the operator manifest (CRDs, RBAC, virt-operator) and then the `KubeVirt` resource that tells it what to deploy.
  - **Inspect or break:** `kubectl -n kubevirt get kv,pods`, the conditions on the `kubevirt` resource, and the error from applying the resource first.
  - **Recall:** Say what each of the two manifests contains.
  - **Log and link:** Log the order mistake in `notes/mistakes.md`. Day 3 tests KVM versus emulation.
- **Tutorial (optional):** [Installation - KubeVirt user guide](https://kubevirt.io/user-guide/cluster_admin/installation/). Go to: Installing KubeVirt on Kubernetes. Why: gives the project's requirements and install steps, to compare with your pinned manifests. About 10 min.

### Do
1. Download the manifests for your chosen version into the repo:
   ```bash
   export KV_VERSION=$(curl -s https://storage.googleapis.com/kubevirt-prow/release/kubevirt/kubevirt/stable.txt)
   mkdir -p clusters/lab-k3s/kubevirt && cd clusters/lab-k3s/kubevirt
   curl -LO https://github.com/kubevirt/kubevirt/releases/download/${KV_VERSION}/kubevirt-operator.yaml
   curl -LO https://github.com/kubevirt/kubevirt/releases/download/${KV_VERSION}/kubevirt-cr.yaml
   echo "$KV_VERSION" > VERSION
   grep -m3 'image:' kubevirt-operator.yaml
   ```
2. Break it on purpose: apply the custom resource before the operator, `kubectl apply --server-side -f kubevirt-cr.yaml`. Read the error (the `KubeVirt` kind doesn't exist yet, because its CRD comes with the operator).
3. Install in the right order and wait:
   ```bash
   kubectl apply --server-side -f kubevirt-operator.yaml
   kubectl -n kubevirt rollout status deploy/virt-operator
   kubectl apply --server-side -f kubevirt-cr.yaml
   kubectl -n kubevirt wait kv kubevirt --for condition=Available --timeout=10m
   kubectl -n kubevirt get pods -o wide
   ```
4. Look at what was added:
   ```bash
   kubectl api-resources --api-group=kubevirt.io
   kubectl get crd | grep kubevirt
   kubectl -n kubevirt get kubevirt kubevirt -o jsonpath='{.status.observedKubeVirtVersion}{"\n"}{.status.phase}{"\n"}'
   kubectl get clusterroles | grep kubevirt.io
   ```
5. Check `virt-handler` is happy on the node: `kubectl -n kubevirt logs ds/virt-handler --tail 20` and `kubectl get node -o json | jq '.items[0].status.allocatable' | grep -i kvm` (the handler advertises `devices.kubevirt.io/kvm` as a node resource).
6. Commit: `git add . && git commit -m "feat: kubevirt pinned manifests"`.

**Break/fix.** Step 2 above: apply the KubeVirt resource before the operator.

:::details Break/fix answer (try it first)
The API server reports that no match for kind `KubeVirt` exists, because the CRD ships with the operator manifest. Install the operator first.
:::

### Check yourself
- Why did applying the custom resource first fail?
- Why does the install use server-side apply?
- What node resource does `virt-handler` advertise, and what uses it?

Docs: kvinst kvupd kvrel

## Day 3: Hardware virtualisation and the emulation fallback
Goal: Boot a small test VM under KVM, then under software emulation, and measure why emulation is a last resort.

### Learn (20 min)
- With KVM, guest code runs directly on the CPU and the kernel handles the switches between guest and host. Without it, QEMU can emulate the CPU in software (TCG). That works on any machine, including inside a VM with no nested virtualisation, but it's many times slower.
- KubeVirt only uses emulation if you enable it: `spec.configuration.developerConfiguration.useEmulation: true` in the KubeVirt resource. The docs present it as a fallback when hardware virtualisation isn't available, which is the only time to use it: performance is poor, and it hides a node that's misconfigured.
- A VMI is the simplest object to test with: it runs once and is gone when deleted. The CirrOS demo container disk is a tiny image made for tests.
- **How to learn this:**
  - **Anchor:** KVM runs guest code on the CPU; emulation (TCG) interprets it in software, many times slower.
  - **Inspect or break:** `ps` on the host for `accel=kvm`, boot-time comparison, and `kubectl get kubevirt -o yaml` for `useEmulation`.
  - **Recall:** Explain when emulation is acceptable.
  - **Log and link:** Log the timings in `notes/mistakes.md`. Day 4 installs virtctl.
- **Tutorial (optional):** [Installation - KubeVirt user guide](https://kubevirt.io/user-guide/cluster_admin/installation/). Go to: Validate Hardware Virtualization Support. Why: shows the project's host check with virt-host-validate and where emulation fits. About 10 min.

### Do
1. Create a test VMI with a CirrOS container disk and time its boot:
   ```yaml /tmp/vmi-cirros.yaml
   apiVersion: kubevirt.io/v1
   kind: VirtualMachineInstance
   metadata:
     name: cirros
   spec:
     domain:
       devices:
         disks:
           - name: root
             disk: {bus: virtio}
       resources:
         requests:
           memory: 128Mi
     volumes:
       - name: root
         containerDisk:
           image: quay.io/kubevirt/cirros-container-disk-demo
   ```
   ```bash
   kubectl apply -f /tmp/vmi-cirros.yaml
   time kubectl wait vmi cirros --for condition=Ready --timeout=5m
   kubectl get vmi cirros -o wide
   kubectl get pods -l kubevirt.io=virt-launcher
   ```
2. Confirm it's using KVM: find the QEMU process on the host and look for `accel=kvm` (or `-enable-kvm`) in its arguments:
   ```bash
   ps -eo args | grep -m1 '[q]emu-kvm' | tr ' ' '\n' | grep -E 'accel|kvm' | head
   ```
3. Delete it, turn on emulation, and boot it again:
   ```bash
   kubectl delete vmi cirros
   kubectl -n kubevirt patch kubevirt kubevirt --type=merge \
     -p '{"spec":{"configuration":{"developerConfiguration":{"useEmulation":true}}}}'
   kubectl apply -f /tmp/vmi-cirros.yaml
   time kubectl wait vmi cirros --for condition=Ready --timeout=10m
   ps -eo args | grep -m1 '[q]emu-kvm' | tr ' ' '\n' | grep -E 'accel|tcg' | head
   ```
   Note that `Ready` means the VMI is running, not that the guest has finished booting. Use `virtctl console cirros` once virtctl is installed tomorrow to see the difference in boot speed for yourself.
4. Turn emulation off again and confirm the KubeVirt resource no longer has it:
   ```bash
   kubectl delete vmi cirros
   kubectl -n kubevirt patch kubevirt kubevirt --type=json -p '[{"op":"remove","path":"/spec/configuration/developerConfiguration/useEmulation"}]'
   kubectl -n kubevirt get kubevirt kubevirt -o jsonpath='{.spec.configuration}{"\n"}'
   ```
5. Write in `notes/week-22.md` when you'd use emulation (a laptop VM with no nested virtualisation, a CI runner) and why not otherwise.

**Break/fix.** Turn on `useEmulation` and boot the CirrOS VMI again; compare boot times.

:::details Break/fix answer (try it first)
Boot is much slower, because QEMU interprets the guest CPU in software. Turn emulation off again, and delete and recreate the VMI so it picks up KVM.
:::

### Check yourself
- What does TCG do that KVM leaves to the hardware?
- How did you prove which accelerator QEMU was using?
- Why is leaving emulation on "just in case" a bad idea on a real cluster?

Docs: kvinst kvvmi

## Day 4: Install virtctl and explore the API
Goal: Install `virtctl` at the cluster's version, learn its main commands, and explore the VM API with `kubectl explain`.

### Learn (20 min)
- `kubectl` can create, list and delete VMs, but `virtctl` adds what plain kubectl can't do: serial console and VNC access, SSH and SCP through port forwarding, start, stop, restart, migrate, image upload, and `expose` to create Services.
- Use the same `virtctl` version as the cluster; it's published with each release. It can also be installed as a kubectl plugin with krew (`kubectl virt`).
- KubeVirt ships cluster roles `kubevirt.io:view`, `kubevirt.io:edit` and `kubevirt.io:admin`. The edit and admin roles include console, VNC and port-forward access.
- **How to learn this:**
  - **Anchor:** virtctl does what kubectl cannot (console, VNC, ssh, expose, migrate) and must match the cluster's version.
  - **Inspect or break:** `virtctl version`, `virtctl console`, and `kubectl explain vmi.spec`.
  - **Recall:** List five virtctl subcommands and what each is for.
  - **Log and link:** Log version-skew warnings in `notes/mistakes.md`. Day 5 keeps config in git.

### Do
1. Download `virtctl` matching your cluster and install it in your user's path:
   ```bash
   KV_VERSION=$(cat ~/k8s-lab/clusters/lab-k3s/kubevirt/VERSION)
   curl -L -o /tmp/virtctl https://github.com/kubevirt/kubevirt/releases/download/${KV_VERSION}/virtctl-${KV_VERSION}-linux-amd64
   install -m 0755 /tmp/virtctl ~/.local/bin/virtctl
   virtctl version
   echo 'source <(virtctl completion bash)' >> ~/.bashrc
   ```
2. Run the CirrOS VMI again and use the console: `virtctl console cirros` (log in with the user and password the CirrOS login banner shows; `Ctrl+]` leaves the console). Run `uname -a` and `ip a` inside, then leave and delete the VMI.
3. Explore the API and save what you find useful in `notes/kubevirt-arch.md`:
   ```bash
   kubectl explain vm.spec --recursive | head -40
   kubectl explain vm.spec.runStrategy
   kubectl explain vm.spec.template.spec.domain.devices.interfaces
   virtctl help
   ```
4. Give a ServiceAccount the edit role in a namespace and check what it can do:
   ```bash
   kubectl create namespace vms
   kubectl -n vms create serviceaccount vm-user
   kubectl -n vms create rolebinding vm-user-edit --clusterrole=kubevirt.io:edit --serviceaccount=vms:vm-user
   kubectl auth can-i create virtualmachines -n vms --as=system:serviceaccount:vms:vm-user
   kubectl auth can-i get virtualmachineinstances/console -n vms --subresource=console --as=system:serviceaccount:vms:vm-user
   kubectl auth can-i create virtualmachines -n default --as=system:serviceaccount:vms:vm-user
   ```
5. Break it on purpose: download a `virtctl` from an older release and run `virtctl version` and a console command with it. Note any warning about the version difference, then go back to the matching binary.
6. Commit: `git add . && git commit -m "notes: virtctl and kubevirt api"`. Keep the `vms` namespace: the rest of the phase uses it.

**Break/fix.** Step 5 above: run an older `virtctl` against the cluster.

:::details Break/fix answer (try it first)
`virtctl version` prints a client and server mismatch warning and some subcommands may fail against newer APIs. Use the matching binary.
:::

### Check yourself
- Name four things `virtctl` does that `kubectl` alone can't.
- Which KubeVirt cluster role would you give someone who should run VMs and use their consoles?
- Where does the `kubevirt.io:edit` role come from?

Docs: virtctl kvaccess rbac

## Day 5: KubeVirt configuration in git, upgrades and removal
Goal: Keep the KubeVirt resource's configuration in git, enable the feature gates later weeks need, and practise a full uninstall and reinstall.

### Learn (20 min)
- Cluster-wide settings go in the KubeVirt resource under `spec.configuration`: feature gates, emulation, migration settings, eviction strategy and more. Editing it by hand drifts from git; keeping your own copy of `kubevirt-cr.yaml` with the settings makes it reproducible.
- Some features are behind feature gates. Week 24's VM snapshots and clones need the `Snapshot` gate, according to the user guide. Check the list for your release, because gates are promoted and removed over time.
- Upgrades are supported from the latest patch of one minor version to the latest patch of the next. Updating the operator manifest updates KubeVirt; running VMs keep running and their launcher pods are only updated if you opt in with `workloadUpdateStrategy`.
- To remove KubeVirt, delete the KubeVirt resource first and wait for the operator to remove its components, then delete the operator manifest. Deleting the operator first leaves the components behind with nothing to clean them up.
- **How to learn this:**
  - **Anchor:** Cluster-wide configuration lives in the KubeVirt resource under `spec.configuration`, so keep it in git.
  - **Inspect or break:** `kubectl get kubevirt kubevirt -o yaml`, virt-controller logs, and a typo'd feature gate.
  - **Recall:** Name two settings that live there.
  - **Log and link:** Log feature-gate and uninstall issues in `notes/mistakes.md`. Day 6 rebuilds from git.
- **Tutorial (optional):** [Updating and deletion - KubeVirt user guide](https://kubevirt.io/user-guide/cluster_admin/updating_and_deletion/). Go to: Deleting KubeVirt. Why: gives the project's order for removing KubeVirt, to check your uninstall. About 10 min.

### Do
1. Edit `clusters/lab-k3s/kubevirt/kubevirt-cr.yaml` to add the configuration you want, then apply it:
   ```yaml clusters/lab-k3s/kubevirt/kubevirt-cr.yaml
   apiVersion: kubevirt.io/v1
   kind: KubeVirt
   metadata:
     name: kubevirt
     namespace: kubevirt
   spec:
     certificateRotateStrategy: {}
     configuration:
       developerConfiguration:
         featureGates:
           - Snapshot
     customiseComponents: {}
     imagePullPolicy: IfNotPresent
     workloadUpdateStrategy: {}
   ```
   Keep anything else the downloaded file had for your version; this shows the shape.
   ```bash
   kubectl apply --server-side -f clusters/lab-k3s/kubevirt/kubevirt-cr.yaml
   kubectl -n kubevirt get kubevirt kubevirt -o jsonpath='{.spec.configuration.developerConfiguration}{"\n"}'
   ```
2. Write `clusters/lab-k3s/kubevirt/install.sh` (operator, wait, resource, wait for Available) and `uninstall.sh` (delete the resource with `--wait`, then the operator manifest).
3. Read the KubeVirt "Updating and deletion" page and write the upgrade procedure for lab-k3s in `notes/week-22.md`: which version you'd go to next, and what you'd check first.
4. Practise removal and reinstall from the repo, timing it:
   ```bash
   time clusters/lab-k3s/kubevirt/uninstall.sh
   kubectl get ns kubevirt; kubectl get crd | grep -c kubevirt
   time clusters/lab-k3s/kubevirt/install.sh
   ```
5. Break it on purpose (and observe, don't fix by hand): add a feature gate name with a typo to your file and apply it. Check whether the API server accepts it and what the operator or `virt-controller` logs say. Remove the typo.
6. Commit: `git add . && git commit -m "feat: kubevirt config and install scripts"`.

**Break/fix.** Step 5 above: a typo'd feature gate.

:::details Break/fix answer (try it first)
The API server accepts it because gates are free-form strings, and nothing happens: the feature stays off. Check the virt-controller logs and `kubectl get kubevirt -o yaml` to confirm the gate list, then fix the spelling.
:::

### Check yourself
- Why must the KubeVirt resource be deleted before the operator?
- Which feature gate will week 24 need, and how do you confirm it's on?
- What happens to running VMs when you upgrade the operator without a workload update strategy?

Docs: kvupd kvgates kvinst

## Day 6 (weekend): Rebuild and review
Goal: Rebuild the KubeVirt install from scratch, write the phase plan, and merge. Allow about 3 hours.

### Learn (10 min)
- Phase 6 gate: "A VM with an imported root disk and a data disk, reachable by name through a Service from a normal pod, defined entirely in git manifests, and recoverable after you delete and recreate it." Every week from now builds a part of it.
- KubeVirt objects are plain Kubernetes resources, so everything you learned about labels, namespaces, RBAC, Services and storage applies to them.
- **How to learn this:**
  - **Anchor:** The rebuild proves your install is code, not memory.
  - **Inspect or break:** Run install and uninstall from a clean clone and time it.
  - **Recall:** Describe what happens between `kubectl apply -f vm.yaml` and QEMU, without notes.
  - **Log and link:** Log manual steps in `notes/mistakes.md`. Week 23 writes VMs.

### Do
1. Run `uninstall.sh` and `install.sh` once more from a clean clone of the repo (`git clone` into `/tmp/k8s-lab-check`) to prove nothing depends on files outside git.
2. Boot the CirrOS VMI one last time, check it with the console, and delete it.
3. Write a plan for the gate in `notes/phase-06.md`: for each gate requirement, which week covers it and which files will hold it (`apps/vms/...`).
4. Finish `notes/kubevirt-arch.md` with a one-paragraph explanation, in your own words, of what happens between `kubectl apply -f vm.yaml` and a running QEMU process.
5. Write `notes/week-22.md`, then commit, push, open a pull request and merge:
   ```bash
   git add . && git commit -m "notes: week 22 kubevirt install" && git push -u origin phase-06/week-22-kubevirt-install
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

**Break/fix.** Run the install from a clean clone and time it; the first failure is your hidden dependency.

:::details Break/fix answer (try it first)
A missing file or variable means something was not committed (for example the VERSION file). Commit it and rerun until install runs from a clean clone alone.
:::

### Check yourself
- Can you install KubeVirt on a fresh K3s from the repo alone, and how long does it take?
- Which component would you look at first if a VMI stayed in `Scheduling`?
- What would change on a host without hardware virtualisation?

Docs: kvinst kvarch
