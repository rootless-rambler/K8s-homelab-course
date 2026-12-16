---
week: 23
phase: 6
title: Your first VMs
short: Your first VMs
cluster: lab-k3s
branch: phase-06/week-23-first-vms
summary: Write a `VirtualMachine` manifest with a cloud-init user and SSH key. Start, stop and restart it, and connect with `virtctl console`, `virtctl vnc` and `virtctl ssh`. Watch the `virt-launcher` pod and see how the VM relates to it.
lede: You write a Fedora VM by hand with a cloud-init user and your SSH key, drive it through every run strategy, connect to it four different ways, and look inside the virt-launcher pod that hosts it. By Sunday the VM is defined in git and you can delete and recreate it without thinking.
links: kvvm kvrun cloudinit kvaccess
---
All VMs this phase live in namespace `vms`, created last week. This week's VMs boot from container disks, which are disk images shipped as container images. They're quick to start but ephemeral: every boot starts from the image again. Persistent disks come next week.

### What you'll have by Sunday
- `apps/vms/fedora1/`: a VirtualMachine with a cloud-init user `lab`, your SSH public key and the guest agent, managed with Kustomize.
- SSH access to VMs through `virtctl ssh` and through your own `~/.ssh/config`.
- `notes/kubevirt-arch.md` extended with what's inside a `virt-launcher` pod.

## Day 1: Write a VirtualMachine
Goal: Write a VirtualMachine manifest from the API reference, with a container disk, a cloud-init user and your SSH key, and boot it.

### Learn (25 min)
- A VirtualMachine's `spec.template` describes the VMI it creates, the way a Deployment's template describes its pods. Inside it, `domain` is the virtual hardware (CPU, memory, disks, interfaces) and `volumes` says where each disk's data comes from. Every disk names a volume.
- `containerDisk` volumes pull a disk image packaged as a container image, such as `quay.io/containerdisks/fedora`. Writes go to a temporary layer that's thrown away when the VMI stops.
- `cloudInitNoCloud` attaches a small disk with cloud-init data. The guest's cloud-init reads it at first boot to set the hostname, create users, install SSH keys and run commands. User data starts with `#cloud-config`.
- `runStrategy` says whether the VM should be running. `Halted` means it stays off until you start it; `Always` means KubeVirt keeps a VMI running.
- The default network is the pod network with `masquerade` binding: the guest sits behind NAT inside its launcher pod, and the pod's IP is the VM's address in the cluster.
- **How to learn this:**
  - **Anchor:** A VirtualMachine spec is `template.spec.domain` (CPU, memory, devices) plus `volumes` that back each disk.
  - **Inspect or break:** `kubectl get vm,vmi,pod`, `kubectl describe vmi`, and the conditions on the VM.
  - **Recall:** Write a minimal VM manifest from memory.
  - **Log and link:** Log schema errors in `notes/mistakes.md`. Day 2 drives the lifecycle.
- **Tutorial (optional):** [Use KubeVirt](https://kubevirt.io/labs/kubernetes/lab1). Go to: Create a Virtual Machine. Why: is a second, minimal container-disk VM manifest to compare with yours. About 15 min.

### Do
1. Start the branch and make sure you have an SSH key pair on the host:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-06/week-23-first-vms
   ls ~/.ssh/id_ed25519.pub || ssh-keygen -t ed25519 -N '' -f ~/.ssh/id_ed25519
   mkdir -p apps/vms/fedora1
   ```
2. Write `apps/vms/fedora1/vm.yaml`: a VirtualMachine `fedora1` in `vms` with `runStrategy: Halted`, 1 core, 2 GiB of guest memory, a `root` disk from `quay.io/containerdisks/fedora:latest`, a `cloudinit` disk, and the default pod network with masquerade. The cloud-config sets the hostname, keeps the image's default user, adds a user `lab` with passwordless sudo and your public key, and installs and starts `qemu-guest-agent`. Use `kubectl explain vm.spec.template.spec.domain` to find field names.
3. Apply it and check its state before starting:
   ```bash
   kubectl apply -f apps/vms/fedora1/vm.yaml
   kubectl -n vms get vm fedora1
   kubectl -n vms get vmi                  # nothing yet: the VM is Halted
   ```
4. Start it and watch the states, the VMI and the launcher pod appear:
   ```bash
   virtctl -n vms start fedora1
   kubectl -n vms get vm,vmi,pods -w
   ```
   The VM goes through `Starting` to `Running`; the VMI goes through `Scheduling`, `Scheduled` and `Running`.
5. Break it on purpose: change the disk image to `quay.io/containerdisks/fedora:does-not-exist`, stop and start the VM, and find where the error is reported (`kubectl -n vms get vm` status, the launcher pod's events). Put it back.
6. Commit: `git add apps && git commit -m "feat: first fedora vm"`.

:::details Stuck? Reference solution (write yours first)
```yaml apps/vms/fedora1/vm.yaml
apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata:
  name: fedora1
  namespace: vms
  labels:
    app: fedora1
spec:
  runStrategy: Halted
  template:
    metadata:
      labels:
        app: fedora1
    spec:
      domain:
        cpu:
          cores: 1
        memory:
          guest: 2Gi
        devices:
          disks:
            - name: root
              disk: {bus: virtio}
            - name: cloudinit
              disk: {bus: virtio}
          interfaces:
            - name: default
              masquerade: {}
      networks:
        - name: default
          pod: {}
      volumes:
        - name: root
          containerDisk:
            image: quay.io/containerdisks/fedora:latest
        - name: cloudinit
          cloudInitNoCloud:
            userData: |
              #cloud-config
              hostname: fedora1
              users:
                - default
                - name: lab
                  sudo: ALL=(ALL) NOPASSWD:ALL
                  shell: /bin/bash
                  ssh_authorized_keys:
                    - ssh-ed25519 AAAA...your-public-key... you@rocky
              packages:
                - qemu-guest-agent
              runcmd:
                - [systemctl, enable, --now, qemu-guest-agent]
```
A public key is safe to commit; the private key never leaves `~/.ssh`.
:::

### Check yourself
- What's the difference between a disk and a volume in a VMI spec?
- What happens to files you write inside a container-disk VM when it restarts?
- Which object does the VM create when you start it, and which object does that create?

Docs: kvvm kvdisks cloudinit

## Day 2: Start, stop, restart and run strategies
Goal: Drive the VM through its lifecycle and see how each run strategy reacts to a shutdown from inside the guest and to a crash.

### Learn (20 min)
- `virtctl start`, `stop` and `restart` change the VM's desired state. A restart deletes the VMI and creates a new one, so a container-disk VM loses its changes; a reboot from inside the guest keeps the same VMI.
- The run strategies: `Always` (keep it running, even after a shutdown from inside), `RerunOnFailure` (restart only after a failure, so `poweroff` inside the guest leaves it off), `Manual` (no automatic action; start and stop are up to you), `Halted` (keep it off) and `Once` (run once, never restart).
- The old boolean `spec.running` is deprecated in favour of `runStrategy`. Old examples on the internet still use it.
- `virtctl start` and `stop` adjust the run strategy for you where needed; check `kubectl get vm -o yaml` after each to see what changed.
- **How to learn this:**
  - **Anchor:** `runStrategy` decides what KubeVirt does when the guest stops or the pod dies: Always, RerunOnFailure, Manual, Halted.
  - **Inspect or break:** Shutdown from inside the guest and kill the launcher pod under each strategy; record in a table.
  - **Recall:** State which strategies restart after a guest poweroff.
  - **Log and link:** Log your table in `notes/week-23.md`. Day 3 connects to the VM.
- **Tutorial (optional):** [Run Strategies - KubeVirt user guide](https://kubevirt.io/user-guide/compute/run_strategies/). Go to: RunStrategy. Why: lists what each run strategy does, to check your observations. About 10 min.

### Do
1. Prove the container disk is ephemeral. Log in with SSH (Day 3 covers it properly): `virtctl -n vms ssh lab@vm/fedora1 -i ~/.ssh/id_ed25519`. Create a file in `/home/lab`, log out, run `virtctl -n vms restart fedora1`, log in again and see it's gone.
2. Reboot from inside the guest instead (`sudo reboot`): the file survives, and `kubectl -n vms get vmi` shows the same VMI and age.
3. Try each run strategy. For each, run `sudo poweroff` inside the guest and record what KubeVirt does:
   ```bash
   kubectl -n vms patch vm fedora1 --type=merge -p '{"spec":{"runStrategy":"Always"}}'
   kubectl -n vms patch vm fedora1 --type=merge -p '{"spec":{"runStrategy":"RerunOnFailure"}}'
   kubectl -n vms patch vm fedora1 --type=merge -p '{"spec":{"runStrategy":"Manual"}}'
   kubectl -n vms get vm fedora1 -o jsonpath='{.spec.runStrategy}{" "}{.status.printableStatus}{"\n"}'
   ```
4. Break it on purpose: with `Always`, delete the launcher pod (`kubectl -n vms delete pod -l vm.kubevirt.io/name=fedora1`). The VM is killed and a new VMI starts. Repeat with `Manual`: it stays stopped. Write the results in a table in `notes/week-23.md`.
5. Try `virtctl -n vms stop fedora1` while the strategy is `Always` and look at the run strategy afterwards. Then set the strategy back to `Always` in git (the gate needs it running) and apply.
6. Commit: `git add . && git commit -m "feat: fedora1 runStrategy Always"`.

**Break/fix.** Steps 4 and 5 above: kill the launcher pod under `Always` and `Manual`, then stop under `Always`.

:::details Break/fix answer (try it first)
`Always` restarts the VMI. `Manual` leaves it stopped. `virtctl stop` under `Always` changes the strategy to `Halted` in some versions, which is why you set it back in git.
:::

### Check yourself
- What's the difference between `virtctl restart` and `sudo reboot` inside the guest?
- Which run strategy lets a user shut the VM down from inside and have it stay down, but still recovers from a node crash?
- Why is `spec.running` deprecated?

Docs: kvrun kvlife virtctl

## Day 3: Console, VNC and SSH
Goal: Connect to the VM four ways (serial console, VNC, `virtctl ssh`, and plain `ssh` through a proxy command) and know when to use each.

### Learn (20 min)
- `virtctl console` attaches to the VM's serial console over the API server. It works without any network inside the guest, which makes it the tool for boot and network problems. Leave it with `Ctrl+]`.
- `virtctl vnc` opens the graphical console, launching a viewer such as `remote-viewer`. `--proxy-only` just opens a local port so you can use any VNC client, or reach it from another machine over an SSH tunnel.
- `virtctl ssh` wraps your SSH client and tunnels through the API server's port-forward subresource, so it needs no Service or open port. The target is written `user@vm/name` (or `user@vm/name/namespace`).
- All of these go through the API server. For heavy or regular traffic, expose a Service instead (week 25).
- **How to learn this:**
  - **Anchor:** Four ways in: serial console (always works), VNC (graphics), `virtctl ssh` (via API), plain ssh through a proxy command.
  - **Inspect or break:** Remove your key then compare each route's error.
  - **Recall:** Say which route works when networking is broken.
  - **Log and link:** Log the access failures in `notes/mistakes.md`. Day 4 looks inside the pod.
- **Tutorial (optional):** [Accessing Virtual Machines - KubeVirt user guide](https://kubevirt.io/user-guide/user_workloads/accessing_virtual_machines/). Go to: SSH Access. Why: contrasts static key injection through cloud-init with dynamic injection through the guest agent. About 10 min.

### Do
1. Serial console: run `virtctl -n vms restart fedora1` and open `virtctl -n vms console fedora1` straight after to watch the boot messages and cloud-init's output. You can't log in here yet, because `lab` has no password; Day 5 adds one.
2. VNC: install a viewer on the host and connect:
   ```bash
   sudo dnf install -y virt-viewer
   virtctl -n vms vnc fedora1
   virtctl -n vms vnc fedora1 --proxy-only        # prints a local port; connect with any VNC client
   ```
   If you work over SSH from another machine, run `--proxy-only` on the host and forward the port with `ssh -L`.
3. SSH with virtctl, and copy a file:
   ```bash
   virtctl -n vms ssh lab@vm/fedora1 -i ~/.ssh/id_ed25519 -c 'hostname; ip -4 a show eth0'
   echo hello > /tmp/hello.txt
   virtctl -n vms scp -i ~/.ssh/id_ed25519 /tmp/hello.txt lab@vm/fedora1:/tmp/
   ```
4. Plain `ssh` with a proxy command, so tools like Ansible work. Add this to `~/.ssh/config`:
   ```text ~/.ssh/config
   Host vm/*
     ProxyCommand virtctl port-forward --stdio=true %h %p
     User lab
     IdentityFile ~/.ssh/id_ed25519
   ```
   Then `ssh vm/fedora1/vms` (the form is `vm/name/namespace`), and `scp` with dots instead of slashes, as the KubeVirt docs explain.
5. Break it on purpose: remove your key from the cloud-config, restart the VM and try `virtctl ssh`. Read the error, then use the serial console to confirm the VM itself is fine. Put the key back and restart.
6. Write a short "which access method when" list in `notes/week-23.md` and commit.

**Break/fix.** Step 5 above: remove your key then `virtctl ssh`.

:::details Break/fix answer (try it first)
SSH fails with permission denied, while the serial console still shows a healthy guest: the VM is fine, access is not. Restore the key and restart.
:::

### Check yourself
- Which access method works when the guest's network is broken?
- What does `--proxy-only` give you that plain `virtctl vnc` doesn't?
- Why does `virtctl ssh` not need a Service?

Docs: kvaccess virtctl

## Day 4: Inside the virt-launcher pod
Goal: See how the VM maps onto its launcher pod: containers, resource requests, the libvirt domain and the QEMU process on the host.

### Learn (25 min)
- The launcher pod's `compute` container runs `virt-launcher`, libvirt and QEMU. Other containers may carry the container disk or helpers, depending on the VM.
- The pod's memory request is the guest memory plus an overhead for QEMU and libvirt, which KubeVirt calculates. That's why a 2 GiB VM requests more than 2 GiB from the scheduler.
- Inside `compute`, libvirt holds a domain named after the namespace and VM. Its XML is the full virtual hardware definition KubeVirt generated from your spec.
- On the host, the QEMU process belongs to the pod's cgroup. If the pod dies, the VM dies with it: the pod is the VM's process boundary.
- **How to learn this:**
  - **Anchor:** The launcher pod is the VM's whole world: compute container, libvirt domain, QEMU process.
  - **Inspect or break:** `kubectl exec` into compute, `virsh list`, `virsh dumpxml`, and `ps` on the host.
  - **Recall:** Say how VM memory maps to pod requests.
  - **Log and link:** Log scheduling errors in `notes/mistakes.md`. Day 5 uses the guest agent.

### Do
1. List the launcher pod's containers and resource requests and compare them with the VM spec:
   ```bash
   POD=$(kubectl -n vms get pod -l vm.kubevirt.io/name=fedora1 -o name)
   kubectl -n vms get $POD -o jsonpath='{range .spec.containers[*]}{.name}{"  "}{.resources.requests}{"\n"}{end}'
   kubectl -n vms get $POD -o jsonpath='{.metadata.labels}{"\n"}'
   kubectl -n vms get vmi fedora1 -o jsonpath='{.status.nodeName}{" "}{.status.interfaces[0].ipAddress}{"\n"}'
   ```
2. Look at the libvirt domain:
   ```bash
   kubectl -n vms exec $POD -c compute -- virsh list --all
   kubectl -n vms exec $POD -c compute -- virsh dumpxml vms_fedora1 | head -60
   ```
   Use the domain name `virsh list` shows if it differs. Find the CPU, memory, disks and the network interface in the XML.
3. Find the QEMU process on the host and its cgroup:
   ```bash
   PID=$(pgrep -f 'guest=vms_fedora1' | head -1); echo $PID
   ps -o pid,rss,args -p $PID | cut -c1-200
   cat /proc/$PID/cgroup
   ```
4. Compare guest memory, the pod's request, and the QEMU process's resident memory (`kubectl top pod`, `ps` RSS). Note the overhead in `notes/kubevirt-arch.md`.
5. Break it on purpose: give the VM more memory than the node has free (for example `guest: 64Gi`), restart it, and read the VM's status and the launcher pod's events (`Insufficient memory`). Put it back.
6. Commit the notes: `git add notes && git commit -m "notes: inside virt-launcher"`.

**Break/fix.** Step 5 above: ask for more memory than the node has.

:::details Break/fix answer (try it first)
The launcher pod stays Pending with an `Insufficient memory` scheduling event, and the VMI sits in Scheduling. Reduce the guest memory.
:::

### Check yourself
- Why does the launcher pod request more memory than the guest has?
- What's the name of the libvirt domain for a VM, and where does libvirt run?
- What happens to the guest if the launcher pod is evicted?

Docs: kvarch kvvmi

## Day 5: Guest agent and cloud-init in depth
Goal: Use the guest agent to read information from inside the VM, and debug a cloud-init mistake.

### Learn (20 min)
- The QEMU guest agent runs inside the guest and answers KubeVirt's questions: OS version, logged-in users, filesystems, IP addresses. When it's connected, the VMI shows the condition `AgentConnected` and richer status.
- It also enables features: filesystem freezing for consistent snapshots (week 24) and dynamic SSH key injection with the access credentials API.
- Cloud-init failures are quiet: the VM boots, but your user or packages are missing. Inside the guest, `cloud-init status --long` and `/var/log/cloud-init.log` explain what happened. The first line must be `#cloud-config` exactly.
- User data containing secrets (passwords, tokens) should come from a Secret with `cloudInitNoCloud.secretRef` rather than sit in the manifest.
- **How to learn this:**
  - **Anchor:** cloud-init configures the guest at first boot; the guest agent reports from inside.
  - **Inspect or break:** `virtctl guestosinfo`, `cloud-init status --long` and `/var/log/cloud-init.log` in the guest.
  - **Recall:** Say what happens if cloud-init YAML is wrong.
  - **Log and link:** Log cloud-init mistakes in `notes/mistakes.md`. Day 6 moves VMs to git.
- **Tutorial (optional):** [Startup Scripts - KubeVirt user guide](https://kubevirt.io/user-guide/user_workloads/startup_scripts/). Go to: Debugging. Why: covers how to read cloud-init problems from inside a KubeVirt guest. About 10 min.

### Do
1. Check the agent is connected and read what it reports:
   ```bash
   kubectl -n vms get vmi fedora1 -o jsonpath='{range .status.conditions[*]}{.type}={.status}{"\n"}{end}'
   virtctl -n vms guestosinfo fedora1 | jq '.os'
   virtctl -n vms userlist fedora1
   virtctl -n vms fslist fedora1
   ```
2. Inside the guest, check cloud-init: `virtctl -n vms ssh lab@vm/fedora1 -i ~/.ssh/id_ed25519 -c 'cloud-init status --long; sudo systemctl is-active qemu-guest-agent'`.
3. Move a secret into a Secret: create one with user data that also sets a console password for `lab` (`chpasswd` with a password you generate), reference it with `secretRef`, and restart. Log in on the serial console with it. Keep the Secret out of git for now (week 29 encrypts secrets): put its file in `.gitignore`.
   ```bash
   kubectl -n vms create secret generic fedora1-userdata --from-file=userdata=$HOME/fedora1-userdata.yaml
   ```
4. Break it on purpose: in a copy of the VM called `fedora-bad`, remove the `#cloud-config` line from the user data and start it. Find out why `lab` doesn't exist, using the serial console and the default user, or the cloud-init logs. Delete `fedora-bad` when you're done.
5. Break it again: stop the guest agent inside fedora1 (`sudo systemctl stop qemu-guest-agent`) and watch `AgentConnected` go false and `guestosinfo` fail. Start it again.
6. Commit: `git add . && git commit -m "feat: fedora1 user data from a secret"`.

:::details Stuck? Reference solution (write yours first)
```yaml ~/fedora1-userdata.yaml (not in git)
#cloud-config
hostname: fedora1
users:
  - default
  - name: lab
    sudo: ALL=(ALL) NOPASSWD:ALL
    shell: /bin/bash
    lock_passwd: false
    ssh_authorized_keys:
      - ssh-ed25519 AAAA...your-public-key... you@rocky
chpasswd:
  expire: false
  users:
    - name: lab
      password: use-a-generated-password
      type: text
packages:
  - qemu-guest-agent
runcmd:
  - [systemctl, enable, --now, qemu-guest-agent]
```
```yaml Volume in vm.yaml
        - name: cloudinit
          cloudInitNoCloud:
            secretRef:
              name: fedora1-userdata
```
:::

### Check yourself
- Which condition tells you the guest agent is connected?
- Where would you look first if a cloud-init user wasn't created?
- Why put user data in a Secret, and what does that not protect against?

Docs: cloudinit kvstartup kvaccess

## Day 6 (weekend): VMs from git, and two VMs talking
Goal: Manage the VM with Kustomize, delete and recreate it from git, and connect two VMs over the pod network. Allow about 3 hours.

### Learn (10 min)
- A VM manifest in git plus a Secret you can recreate is all you need to get a container-disk VM back. Next week adds persistent disks, which also need their data to be recoverable.
- VMs on the pod network reach each other and pods by IP, like pods do. Names come next, with Services in week 25.
- **How to learn this:**
  - **Anchor:** A VM manifest plus its Secret in Kustomize rebuilds the VM.
  - **Inspect or break:** Delete and recreate; time until `virtctl ssh` works.
  - **Recall:** List the files a VM needs in git.
  - **Log and link:** Log manual steps in `notes/mistakes.md`. Week 24 adds storage.

### Do
1. Add `apps/vms/fedora1/kustomization.yaml` listing `vm.yaml`. Delete the VM and recreate it from git with `kubectl apply -k apps/vms/fedora1`, recreating the Secret first. Time it until `virtctl ssh` works.
2. Create a second VM `fedora2` from the same base with a Kustomize overlay or a copy that changes the name and hostname.
3. From fedora1, ping and SSH to fedora2 by its VMI IP (`kubectl -n vms get vmi -o wide`). Then from a normal pod (`kubectl -n vms run t --rm -it --image=busybox -- sh`), reach fedora2's IP on port 22 with `nc -zv`.
4. Write the run-strategy table, access methods and launcher notes into a tidy `notes/week-23.md`.
5. Commit, push, open a pull request and merge:
   ```bash
   git add . && git commit -m "notes: week 23 first vms" && git push -u origin phase-06/week-23-first-vms
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

**Break/fix.** Delete the VM and its Secret, then apply the VM without recreating the Secret first.

:::details Break/fix answer (try it first)
The VM fails to start because cloud-init references a missing Secret. Create the Secret first, then the VM, and commit that order into your apply script.
:::

### Check yourself
- How long does it take to get fedora1 back from git after deleting it?
- What part of the VM's state is not in git?
- Why is reaching a VM by IP not good enough for the gate?

Docs: kvvm kust kvaccess
