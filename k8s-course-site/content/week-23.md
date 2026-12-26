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
Last week you installed the machinery. This week you write real VMs: a Fedora VM, by hand, that creates its own user with your SSH key on first boot. You will turn it on and off in every way KubeVirt offers, connect to it four ways, and open up its launcher pod to see the QEMU process inside.

All VMs this phase live in the namespace `vms`, created last week. This week's VMs boot from **container disks**: disk images shipped as container images. They start quickly but forget everything when the VM restarts, because every boot starts from the image again. That is perfect for learning, and you will see it happen. Disks that keep their data come next week.

Each day has the usual shape: **Learn** (plain-English teaching, read it first), **Do** (steps, each with what you should see), **Check yourself** (answers hidden until you click). If a day needs a page on another website, a box at the top of the day says so in bold. Links at the bottom are optional extras.

### What you'll have by Sunday
- `apps/vms/fedora1/`: a VirtualMachine with a cloud-init user `lab`, your SSH public key and the guest agent, managed with Kustomize.
- SSH access to VMs through `virtctl ssh` and through your own `~/.ssh/config`.
- `notes/kubevirt-arch.md` extended with what's inside a `virt-launcher` pod.

### This week's git habit
- Work on the branch `phase-06/week-23-first-vms`; the weekend merges it.
- VM manifests go under `apps/vms/<name>/`. Public SSH keys may be committed; private keys and passwords never.
- Every day ends with a commit.

## Day 1: Write a VirtualMachine
Goal: Write a VirtualMachine manifest from the API reference, with a container disk, a cloud-init user and your SSH key, and boot it.

:::note
**Outside reading needed today: none.** The annotated manifest below teaches every field you need, and `kubectl explain` on your own cluster is your reference.
:::

### Learn (25 min)

#### The problem: describing a whole computer in YAML
A pod spec says "run this image with this command". A VM is a whole computer, so its spec has to describe hardware: how many CPUs, how much memory, which disks plugged into which slots, which network cards, and what the computer should do on its first boot. KubeVirt keeps this familiar by copying the shape of a Deployment.

#### The shape: a VM is a template plus a power switch
```text The parts of a VirtualMachine
VirtualMachine
├─ spec.runStrategy          the power switch: should it be running?
└─ spec.template             the blueprint for the VMI it creates (like a Deployment's pod template)
   ├─ metadata.labels        labels that end up on the VMI and its launcher pod
   └─ spec
      ├─ domain              the virtual hardware
      │  ├─ cpu, memory
      │  └─ devices
      │     ├─ disks         slots where disks are plugged in
      │     └─ interfaces    network cards
      ├─ networks            which network each card is wired to
      └─ volumes             where each disk's data comes from
```

#### Disks and volumes: the slot and the cartridge
This is the part that confuses everyone at first. Think of an old games console:
- A **disk** (under `domain.devices.disks`) is a **slot** on the console: "there's a slot called `root`, and it's a fast virtio slot".
- A **volume** (under `volumes`) is the **cartridge**: "the cartridge called `root` contains the Fedora image".

They are matched **by name**. Every disk must have a volume with the same name. The split exists because the same kind of data can be presented in different ways (as a disk, a CD-ROM, or a LUN), and the same kind of slot can hold data from many sources (a container image, a PVC, a cloud-init blob). Where the analogy breaks: you can't swap cartridges while the console is on (mostly; hot-plugging exists but this course doesn't use it).

#### Two kinds of volume today
- **`containerDisk`**: the disk image comes from a container image, such as `quay.io/containerdisks/fedora`. The launcher pod pulls it like any image. Writes go to a temporary layer that is **thrown away when the VMI stops**. Every boot starts fresh from the image.
- **`cloudInitNoCloud`**: a tiny generated disk holding first-boot instructions. Inside the guest, the program **cloud-init** looks for this disk at boot and follows the instructions: set the hostname, create users, add SSH keys, install packages, run commands. The instructions (called **user data**) are YAML that must start with the exact line `#cloud-config`.

Cloud-init is like a note taped to a new laptop: "Name this machine fedora1. Make an account called lab. Here's the key to its door." The new owner (cloud-init) follows it on the first boot.

#### The network: masquerade
Each VM needs a network card (`interfaces`) wired to a network (`networks`), matched by name again. The default is the **pod network** with **masquerade** binding: the guest sits behind a small NAT router inside its own launcher pod. The guest gets a private address; to the rest of the cluster, the VM *is* the pod's IP. Week 25 explains this in depth; today, just copy it.

#### The power switch: runStrategy
`runStrategy: Halted` means "exists, but off". `Always` means "keep it running". You create the VM `Halted` today so you can see the difference between the VM existing and it running. Day 2 covers all the strategies.

#### The annotated manifest
```yaml apps/vms/fedora1/vm.yaml (annotated)
apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata:
  name: fedora1
  namespace: vms
  labels:
    app: fedora1
spec:
  runStrategy: Halted                # created switched off; "virtctl start" turns it on
  template:                          # blueprint for the VMI (the running copy)
    metadata:
      labels:
        app: fedora1                 # copied to the VMI and its launcher pod (Services use this in week 25)
    spec:
      domain:                        # the virtual hardware
        cpu:
          cores: 1                   # one virtual CPU core
        memory:
          guest: 2Gi                 # RAM the guest OS sees
        devices:
          disks:                     # the SLOTS
            - name: root             # slot "root"...
              disk: {bus: virtio}    # ...a virtio disk; the guest sees /dev/vda
            - name: cloudinit        # slot for the first-boot instructions (/dev/vdb)
              disk: {bus: virtio}
          interfaces:                # network cards
            - name: default
              masquerade: {}         # guest behind NAT inside the pod
      networks:
        - name: default              # matches the interface name above
          pod: {}                    # wired to the normal pod network
      volumes:                       # the CARTRIDGES, matched to disks by name
        - name: root
          containerDisk:
            image: quay.io/containerdisks/fedora:latest   # Fedora cloud image packaged as a container image
        - name: cloudinit
          cloudInitNoCloud:
            userData: |              # the note taped to the laptop
              #cloud-config
              hostname: fedora1
              users:
                - default            # keep the image's own default user ("fedora")
                - name: lab          # add our user
                  sudo: ALL=(ALL) NOPASSWD:ALL
                  shell: /bin/bash
                  ssh_authorized_keys:
                    - ssh-ed25519 AAAA...your-public-key... you@rocky
              packages:
                - qemu-guest-agent   # helper that reports from inside the guest (Day 5)
              runcmd:
                - [systemctl, enable, --now, qemu-guest-agent]
```

`memory.guest` is what the guest sees. You don't set a pod memory request yourself: KubeVirt adds an overhead for QEMU and sets the launcher pod's request for you (Day 4 measures it).

#### Words you just met
| Word | Plain meaning |
|---|---|
| `domain` | The virtual hardware of the VM |
| Disk | A slot in the virtual hardware, matched to a volume by name |
| Volume | Where a disk's data comes from |
| `containerDisk` | A volume from a container image; changes are lost when the VMI stops |
| cloud-init | A program in cloud images that configures the machine on first boot |
| User data | The `#cloud-config` instructions cloud-init follows |
| `cloudInitNoCloud` | A volume that delivers user data as a small disk |
| Masquerade | The guest sits behind NAT and uses the pod's IP to the outside |
| `runStrategy` | The VM's power policy: Halted, Always, and others |

### Do
1. **Start the branch and make sure you have an SSH key pair.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-06/week-23-first-vms
   ls ~/.ssh/id_ed25519.pub || ssh-keygen -t ed25519 -N '' -f ~/.ssh/id_ed25519
   cat ~/.ssh/id_ed25519.pub
   mkdir -p apps/vms/fedora1
   ```
   You should see one line starting `ssh-ed25519 AAAA...`. That is your **public** key, safe to put in git. The file without `.pub` is the private key; it never leaves `~/.ssh`.

2. **Write the VM.** Type `apps/vms/fedora1/vm.yaml` from the annotated version, pasting your real public key line in place of the placeholder. Check field names against your cluster as you go, for example:
   ```bash
   kubectl explain vm.spec.template.spec.domain.memory
   kubectl explain vm.spec.template.spec.volumes.cloudInitNoCloud
   ```
   Then let the API server check your file without creating anything:
   ```bash
   kubectl apply -f apps/vms/fedora1/vm.yaml --dry-run=server
   ```
   You should see `virtualmachine.kubevirt.io/fedora1 created (server dry run)`. An error such as `unknown field "spec.template.spec.domain.devices.disk"` points at the line to fix (here, `disk` should be `disks`). A message from the `virtualmachine-validator.kubevirt.io` webhook, such as a disk with no matching volume, comes from virt-api checking your VM.

3. **Apply it and look before starting.**
   ```bash
   kubectl apply -f apps/vms/fedora1/vm.yaml
   kubectl -n vms get vm fedora1
   kubectl -n vms get vmi
   ```
   You should see:
   ```text Expected output, roughly
   NAME      AGE   STATUS    READY
   fedora1   5s    Stopped   False
   No resources found in vms namespace.
   ```
   The VM exists, but it is off, so there is no VMI and no pod. That's `Halted`.

4. **Start it and watch the chain appear.** In one terminal:
   ```bash
   kubectl -n vms get vm,vmi,pods -w
   ```
   In another:
   ```bash
   virtctl -n vms start fedora1
   ```
   In the first terminal you should see, over a minute or two: the VM go `Starting` then `Running`; a VMI `fedora1` appear and go `Pending`, `Scheduling`, `Scheduled`, `Running`; and a pod `virt-launcher-fedora1-xxxxx` go `Init`, `PodInitializing`, `Running`. The first start is slower because the Fedora container disk (several hundred MB) is downloaded. Stop the watch with `Ctrl+C`.

   Check it's really booted: `kubectl -n vms get vmi fedora1` should show `Running` with an IP. If the VM sits at `Starting` for many minutes, `kubectl -n vms describe pod -l vm.kubevirt.io/name=fedora1` and read the Events.

5. **Make the file match reality.** `virtctl start` did not just press a button; it changed the live VM's power switch:
   ```bash
   kubectl -n vms get vm fedora1 -o jsonpath='{.spec.runStrategy}{"\n"}'
   ```
   You should see `Always`. Your file still says `Halted`, so re-applying it now would switch the VM off again (the file wins, as in week 1). Change `runStrategy: Halted` to `runStrategy: Always` in `vm.yaml` so the file says what you want. Day 2 explores this properly.

6. **Break it on purpose: a bad image tag.** Change the image to `quay.io/containerdisks/fedora:does-not-exist`, apply, and look:
   ```bash
   kubectl apply -f apps/vms/fedora1/vm.yaml
   kubectl -n vms get vm fedora1 -o jsonpath='{range .status.conditions[*]}{.type}={.status}{"\n"}{end}'
   ```
   You should see a condition like `RestartRequired=True`. Changes to the template only apply the **next time the VM starts**; the running VMI keeps its old spec. So restart it and watch:
   ```bash
   virtctl -n vms restart fedora1
   kubectl -n vms get vm fedora1 -w
   ```
   After a little while the STATUS column should show `ErrImagePull` and then `ImagePullBackOff`, the same words you know from pods. The details are in the launcher pod's events:
   ```bash
   kubectl -n vms describe pod -l vm.kubevirt.io/name=fedora1 | tail -8
   ```
   You should see `Failed to pull image "quay.io/containerdisks/fedora:does-not-exist": ... not found`. The lesson: a VM's problems are often plain pod problems, so read the launcher pod's events. Put the tag back to `latest`, apply, and restart:

   ```bash
   virtctl -n vms restart fedora1
   ```

7. **Commit.**
   ```bash
   git add apps/vms && git commit -m "feat: first fedora vm"
   ```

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
This is the file as you first write it. After step 5 yours says `runStrategy: Always`. A public key is safe to commit; the private key never leaves `~/.ssh`.
:::

### Check yourself
:::details What's the difference between a disk and a volume in a VMI spec?
A disk is a slot in the virtual hardware (its name and bus, such as virtio). A volume is the data source plugged into it (a container image, a PVC, cloud-init data). They are matched by name, and every disk needs a volume.
:::

:::details What happens to files you write inside a container-disk VM when it restarts?
They are lost. Writes go to a temporary layer that is thrown away when the VMI stops; the next boot starts again from the image.
:::

:::details Which object does the VM create when you start it, and which object does that create?
The VM creates a VirtualMachineInstance (VMI). For the VMI, virt-controller creates a virt-launcher pod, which runs QEMU.
:::

:::details You changed the VM's image and nothing happened. Why?
Template changes apply the next time the VM starts. The VM shows a `RestartRequired` condition until you restart it.
:::

### Extra reading (optional, not needed to finish today)
- The [KubeVirt lab "Use KubeVirt"](https://kubevirt.io/labs/kubernetes/lab1), section "Create a Virtual Machine", has a second minimal container-disk VM to compare with yours.

Docs: kvvm kvdisks cloudinit

## Day 2: Start, stop, restart and run strategies
Goal: Drive the VM through its lifecycle and see how each run strategy reacts to a shutdown from inside the guest and to a crash.

:::note
**Outside reading needed today: none.** The run strategy table below is all you need.
:::

### Learn (20 min)

#### The problem: who decides whether the VM is on?
A Deployment's pods should always be running; if one stops, it's replaced. VMs are different. Sometimes a user inside the VM types `poweroff` and *means it*. Sometimes the node crashes and the VM should come back. Sometimes you want it off for the weekend. KubeVirt needs to know, for each VM, how to treat each of these events. That's the **run strategy**.

#### Two ways a VM can stop
- **From inside**: someone runs `poweroff` in the guest. QEMU exits cleanly and the VMI ends as `Succeeded`.
- **From outside, by accident**: the launcher pod is killed, the node dies, QEMU crashes. The VMI ends as `Failed`.

The run strategy is a rule saying what to do after each.

#### The strategies
Think of a night-shift caretaker who checks a machine's power light:

| `runStrategy` | Caretaker's rule | After guest `poweroff` | After a crash or pod kill |
|---|---|---|---|
| `Always` | "This must always be on." | Starts a new VMI | Starts a new VMI |
| `RerunOnFailure` | "Turn it back on only if it fell over." | Stays off | Starts a new VMI |
| `Manual` | "Don't touch it; humans decide." | Stays off | Stays off |
| `Halted` | "This must be off." | (already off) | (already off) |
| `Once` | "Run it one time, then leave it." | Stays off | Stays off |

`RerunOnFailure` is often what people really want for a server that users manage themselves: an admin can shut it down from inside and it stays down, but a node crash brings it back.

#### What the virtctl buttons really do
`virtctl start`, `stop` and `restart` are not magic buttons; they change the VM's desired state:
- `start` on a `Halted` VM changes `runStrategy` to `Always`.
- `stop` on an `Always` (or `RerunOnFailure`) VM changes `runStrategy` to `Halted`.
- With `Manual`, start and stop just start and stop without changing the strategy, because "humans decide" is the whole point.
- `restart` deletes the VMI and lets the strategy create a new one.

That's why yesterday's `start` changed your live VM to `Always`. If your git file says something different, the next `kubectl apply` wins. You'll check these rules yourself in step 6; behaviour has shifted a little between versions, so trust what your cluster does.

#### Restart versus reboot
- `virtctl restart` **kills the VMI** and creates a new one: new QEMU process, new launcher pod. For a container disk VM, that means a **fresh disk**.
- `sudo reboot` inside the guest is like pressing the reset button on a PC: the same QEMU process, the same VMI, the same pod, the same (temporary) disk. Your files survive.

#### Why not `spec.running`?
Older KubeVirt examples use `spec.running: true/false`. That boolean can only say "on" or "off", not "restart only on failure" or "humans decide", so it was replaced by `runStrategy` and is deprecated. You can't set both. If you copy an old example from the internet, convert `running: true` to `runStrategy: Always` and `running: false` to `runStrategy: Halted`.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Run strategy | The VM's rule for when it should be running |
| `Succeeded` / `Failed` | How a VMI ended: clean shutdown from inside, or a crash or kill |
| Restart (virtctl) | Throw away the VMI and start a new one |
| Reboot (in guest) | The same VMI resets itself; nothing changes in Kubernetes |
| `spec.running` | The old on/off boolean, deprecated in favour of `runStrategy` |

### Do
1. **Set up SSH for ephemeral VMs.** Day 3 explains SSH properly; today you just need it to work. Because every restart of a container-disk VM generates new SSH host keys, your SSH client would complain loudly that the "host identification has changed". For these throwaway lab VMs, turn host key checking off with a small shell function. Add this to `~/.bashrc`, then `source ~/.bashrc`:
   ```bash ~/.bashrc
   # SSH into a VM in namespace vms through the API server, without saving host keys (lab only)
   vssh() {
     virtctl -n vms ssh -i ~/.ssh/id_ed25519 \
       -t '-o StrictHostKeyChecking=no' -t '-o UserKnownHostsFile=/dev/null' "$@"
   }
   ```
   `-t` passes an option to the real `ssh` program. Test it: `vssh lab@vm/fedora1 -c hostname`. You should see `fedora1` (plus a harmless "Permanently added" warning). If you see `Permission denied (publickey)`, cloud-init hasn't finished yet or the key in your file is wrong; wait a minute and retry. If `virtctl ssh` rejects `-t`, your version names it differently: check `virtctl ssh --help` for the "local ssh opts" flag.

2. **Prove the container disk is ephemeral.**
   ```bash
   vssh lab@vm/fedora1 -c 'echo hello > ~/proof.txt; ls -l ~/proof.txt'
   virtctl -n vms restart fedora1
   kubectl -n vms wait vmi fedora1 --for condition=Ready --timeout=5m
   sleep 30; vssh lab@vm/fedora1 -c 'ls -l ~/proof.txt'
   ```
   The first command shows the file. After the restart you should see `ls: cannot access '/home/lab/proof.txt': No such file or directory`. The `lab` user still exists, because cloud-init ran again on the fresh disk, but your file is gone. (The `wait` might return immediately if it catches the old VMI before it's deleted; the `sleep` covers that. If SSH fails, wait a little longer and retry.)

3. **Reboot from inside instead.**
   ```bash
   vssh lab@vm/fedora1 -c 'echo hello > ~/proof.txt'
   kubectl -n vms get vmi fedora1
   vssh lab@vm/fedora1 -c 'sudo reboot'
   sleep 60; vssh lab@vm/fedora1 -c 'ls -l ~/proof.txt; uptime'
   kubectl -n vms get vmi fedora1
   ```
   The `reboot` command may end with a "connection closed" message; that's the guest going down. Afterwards the file is still there, `uptime` shows a minute or so, and the VMI has the **same AGE** as before (it was never replaced).

4. **Try each run strategy against a guest poweroff.** For each of `Always`, `RerunOnFailure` and `Manual`, set the strategy, make sure the VM is running, power off from inside, wait, and look:
   ```bash
   S=Always        # then repeat with RerunOnFailure, then Manual
   kubectl -n vms patch vm fedora1 --type=merge -p "{\"spec\":{\"runStrategy\":\"$S\"}}"
   virtctl -n vms start fedora1 2>/dev/null; kubectl -n vms wait vm fedora1 --for condition=Ready --timeout=5m; sleep 30
   vssh lab@vm/fedora1 -c 'sudo poweroff'
   sleep 45
   kubectl -n vms get vm fedora1 -o jsonpath='{.spec.runStrategy}{" "}{.status.printableStatus}{"\n"}'
   kubectl -n vms get vmi
   ```
   You should see, roughly:
   ```text Expected results, roughly
   Always Running              (a new VMI with a young AGE)
   RerunOnFailure Stopped      (no VMI, or one in phase Succeeded)
   Manual Stopped              (no VMI, or one in phase Succeeded)
   ```
   Record each in a table in `notes/week-23.md`. `virtctl start` prints an error if the VM is already running; `2>/dev/null` hides that. The `wait` is on the VM rather than the VMI because, just after a start, the VMI may not exist yet, and `kubectl wait` fails at once on an object that isn't there; the VM has a `Ready` condition too.

5. **Break it on purpose: kill the launcher pod.** This simulates a crash. With `Always`:
   ```bash
   kubectl -n vms patch vm fedora1 --type=merge -p '{"spec":{"runStrategy":"Always"}}'
   virtctl -n vms start fedora1 2>/dev/null; kubectl -n vms wait vm fedora1 --for condition=Ready --timeout=5m
   kubectl -n vms delete pod -l vm.kubevirt.io/name=fedora1
   kubectl -n vms get vmi -w
   ```
   You should see the VMI go `Failed` and disappear, then a new VMI `fedora1` appear and reach `Running`. `Ctrl+C` to stop watching. Repeat the block with `Manual` in place of `Always` in the patch: the VM stays stopped. Add both rows to your table: crash under `Always` restarts, under `Manual` stays down.

6. **See what `virtctl stop` does to the strategy.**
   ```bash
   kubectl -n vms patch vm fedora1 --type=merge -p '{"spec":{"runStrategy":"Always"}}'
   virtctl -n vms start fedora1 2>/dev/null
   virtctl -n vms stop fedora1
   kubectl -n vms get vm fedora1 -o jsonpath='{.spec.runStrategy}{"\n"}'
   virtctl -n vms start fedora1
   kubectl -n vms get vm fedora1 -o jsonpath='{.spec.runStrategy}{"\n"}'
   ```
   You should see `Halted` after the stop and `Always` after the start. The buttons edit the spec. So the source of truth must be git: your file says `Always` (from Day 1 step 5), so apply it to be sure the live VM matches:

   ```bash
   kubectl apply -f apps/vms/fedora1/vm.yaml
   ```

7. **Commit.**
   ```bash
   git add apps notes && git commit -m "feat: fedora1 runStrategy Always"
   ```

**Break/fix.** Steps 5 and 6 above: kill the launcher pod under `Always` and `Manual`, then stop under `Always`.

:::details Break/fix answer (try it first)
`Always` starts a new VMI after the pod is killed; `Manual` leaves it stopped. `virtctl stop` under `Always` changes the run strategy to `Halted`, and `start` changes it back to `Always`, which is why the file in git must say what you want and be re-applied.
:::

### Check yourself
:::details What's the difference between `virtctl restart` and `sudo reboot` inside the guest?
`virtctl restart` deletes the VMI and creates a new one, with a new launcher pod and, for a container disk, a fresh disk. `sudo reboot` resets the guest inside the same QEMU process, so the VMI, pod and disk contents stay.
:::

:::details Which run strategy lets a user shut the VM down from inside and have it stay down, but still recovers from a node crash?
`RerunOnFailure`.
:::

:::details Why is `spec.running` deprecated?
It's a plain on/off boolean, so it can't express rules such as "restart only after a failure" or "humans decide". `runStrategy` replaces it, and the two can't be set together.
:::

:::details Your git file says `Halted` but someone ran `virtctl start`. What happens on the next `kubectl apply`?
The apply sets `runStrategy` back to `Halted`, so the VM is switched off. The file wins.
:::

### Extra reading (optional, not needed to finish today)
- [Run Strategies](https://kubevirt.io/user-guide/compute/run_strategies/) in the user guide, to check your table against the project's description.

Docs: kvrun kvlife virtctl

## Day 3: Console, VNC and SSH
Goal: Connect to the VM four ways (serial console, VNC, `virtctl ssh`, and plain `ssh` through a proxy command) and know when to use each.

:::note
**Outside reading needed today: none.** Everything is on this page.
:::

### Learn (20 min)

#### The problem: getting into a computer that isn't on your network
fedora1 has an address like `10.42.0.x`, but that's the launcher pod's address on the cluster's internal network, and behind it the guest sits behind NAT. From your desk you can't simply `ssh 10.42.0.x`. And when the guest's networking is broken, no network route works at all. So KubeVirt gives you ways in that go **through the API server**, plus the old-fashioned way for when the network is dead.

#### The analogy: four ways to reach someone in a building
- **Serial console**: the intercom at the front door. Text only, but it works even if the building's phones are down (no network needed in the guest). You see boot messages as they happen.
- **VNC**: a CCTV camera with a keyboard. You see the screen exactly as a monitor would and can type, so it works for graphical installers and when SSH is broken.
- **`virtctl ssh`**: a phone call put through the switchboard (the API server). A proper SSH session, no open ports or Services needed.
- **Plain `ssh` with a proxy command**: the same switchboard, but you dial with your normal phone (your own `ssh` client and `~/.ssh/config`), so tools like Ansible and `scp` just work.

Where the analogy breaks: all four go through the same API server and RBAC, so if the API server is down, none of them work.

```text All four routes go through the API server
virtctl console ─┐
virtctl vnc     ─┤                       ┌─ serial port  ─┐
virtctl ssh     ─┼─► API server ─► virt-api ─► virt-handler ─► launcher ─┼─ VNC display   ─┼─► guest
ssh (ProxyCommand: virtctl port-forward) ─┘                       └─ port 22 (TCP) ─┘
```

#### How each one works
- `virtctl console <vm>` attaches your terminal to the VM's **serial port**. Linux cloud images send boot messages and a login prompt there. Leave with `Ctrl+]`. Only one person can be attached at a time.
- `virtctl vnc <vm>` starts a local VNC proxy and launches a viewer program such as `remote-viewer` (from the `virt-viewer` package). With `--proxy-only` it only opens a local port and prints it, so you can use any VNC client, or reach it from another computer over an SSH tunnel.
- `virtctl ssh user@vm/<name>` opens a **port-forward** to port 22 inside the guest through the API server, then runs your local `ssh` program over it. Nothing is exposed to the network.
- `virtctl port-forward --stdio=true vm/<name>/<namespace> 22` does just the tunnel part, reading and writing on its standard input and output. That's exactly what SSH's `ProxyCommand` setting wants: "instead of opening a TCP connection yourself, talk through this command".

```text ~/.ssh/config (annotated)
Host vm/*                                              # applies to any "host" written vm/<name>/<namespace>
  ProxyCommand virtctl port-forward --stdio=true %h %p  # %h = vm/fedora1/vms, %p = 22
  User lab                                             # log in as lab unless you say otherwise
  IdentityFile ~/.ssh/id_ed25519                       # your private key
  StrictHostKeyChecking no                             # lab only: container-disk VMs change keys every restart
  UserKnownHostsFile /dev/null
```

For heavy or regular traffic (a web server, a database), you would not tunnel through the API server. You'd put a Service in front of the VM, like a pod. That's week 25.

#### When to use which
| Situation | Use |
|---|---|
| VM won't boot, or network inside it is broken | Serial console |
| You need the graphical screen (installer, desktop, a guest without serial output) | VNC |
| Normal admin work | `virtctl ssh` |
| Tools that call `ssh` themselves (Ansible, rsync, VS Code remote) | `~/.ssh/config` with `ProxyCommand` |

#### Words you just met
| Word | Plain meaning |
|---|---|
| Serial console | A text terminal on the VM's virtual serial port; needs no network |
| VNC | Remote screen, keyboard and mouse |
| Port-forward | A tunnel from a local port (or stdin/stdout) to a port inside the guest |
| `ProxyCommand` | An SSH setting: reach the host through this command instead of a direct connection |
| Host key | The guest's SSH identity; changes when a container-disk VM restarts |

### Do
1. **Serial console: watch a boot.** Restart the VM and attach straight away:
   ```bash
   virtctl -n vms restart fedora1
   sleep 5; virtctl -n vms console fedora1
   ```
   You should see `Successfully connected to fedora1 console. The escape sequence is ^]`, then kernel boot messages, lines from cloud-init (such as `Cloud-init v. 2x.x running 'modules:final'`), and finally a prompt like `fedora1 login:`. You **can't log in** yet: `lab` only has an SSH key, no password (Day 5 adds one). That's fine; you've proved the guest booted and seen its messages. Leave with `Ctrl+]`. If the attach fails with `VMI is not running`, wait a few seconds and try again: the new VMI isn't there yet.

2. **VNC: see the screen.** If you sit at the Rocky host with a desktop:
   ```bash
   sudo dnf install -y virt-viewer
   virtctl -n vms vnc fedora1
   ```
   A window opens showing the same text login screen. Close it to disconnect. If you work over SSH from another computer (no desktop on the host), use proxy mode instead:
   ```bash
   virtctl -n vms vnc fedora1 --proxy-only --port 5901
   ```
   It prints something like `{"port":5901}` and keeps running. On your own computer, open a tunnel:

   ```bash
   ssh -L 5901:127.0.0.1:5901 you@rocky-host
   ```

   Then point any VNC client at `localhost:5901`. Stop the proxy with `Ctrl+C`. If `--port` is rejected, leave it off and use the port it prints.

3. **SSH with virtctl, and copy a file.**
   ```bash
   vssh lab@vm/fedora1 -c 'hostname; ip -4 a show eth0'
   echo hello > /tmp/hello.txt
   virtctl -n vms scp -i ~/.ssh/id_ed25519 /tmp/hello.txt lab@vm/fedora1:/tmp/
   vssh lab@vm/fedora1 -c 'cat /tmp/hello.txt'
   ```
   You should see `fedora1`, an `eth0` address such as `inet 10.0.2.2/24` (the private NAT address inside the pod, not the pod IP; week 25 explains), and finally `hello`. `vssh` is the function you made on Day 2. `virtctl scp` may ask you to confirm the host key, because it doesn't use your function's options; answer `yes`.

4. **Plain ssh through a proxy command.** Add the annotated block above to `~/.ssh/config` (create the file if it doesn't exist), then tighten its permissions:

   ```bash
   chmod 600 ~/.ssh/config
   ```

   Then:
   ```bash
   ssh vm/fedora1/vms hostname
   ssh vm/fedora1/vms
   ```
   The first prints `fedora1`. The second gives you an interactive shell in the guest as `lab`; leave with `exit`. The form is `vm/<name>/<namespace>`. Your normal `ssh` program is doing the work, with virtctl as the tunnel, which is why Ansible could now reach the VM. If you see `ProxyCommand ... not found`, `virtctl` isn't on the `PATH` that `ssh` uses; put the full path (`/home/<you>/.local/bin/virtctl`) in the config. (Plain `scp` gets confused by the slashes in `vm/fedora1/vms`, because it treats anything with a `/` before the `:` as a local path. Use `virtctl scp` for copying.)

5. **Break it on purpose: remove your key.** Delete the `ssh_authorized_keys` line and the key line under it from the user data in `vm.yaml`, apply, and restart:
   ```bash
   kubectl apply -f apps/vms/fedora1/vm.yaml
   virtctl -n vms restart fedora1
   sleep 90; vssh lab@vm/fedora1 -c hostname
   ```
   You should see `lab@vm/fedora1: Permission denied (publickey,gssapi-keyex,gssapi-with-mic).` Now check whether the VM itself is healthy with the route that needs no SSH: `virtctl -n vms console fedora1`. You see the normal boot messages and a login prompt. So the guest is fine; only access is broken. That's the triage habit: **console first** tells you whether it's the VM or the way in. Leave the console, put the key back, apply, restart, and confirm `vssh lab@vm/fedora1 -c hostname` works again.

6. **Write down which method when, and commit.** Put a short version of the "when to use which" table, in your own words, in `notes/week-23.md`:
   ```bash
   git add apps notes && git commit -m "notes: vm access methods"
   ```

**Break/fix.** Step 5 above: remove your key, then `virtctl ssh`.

:::details Break/fix answer (try it first)
SSH fails with `Permission denied (publickey)`, while the serial console shows a healthy guest with a login prompt: the VM is fine, access is not. cloud-init only adds the keys you give it, so restore the key in the user data, apply and restart (a container-disk VM re-runs cloud-init on every fresh boot).
:::

### Check yourself
:::details Which access method works when the guest's network is broken?
The serial console (`virtctl console`), and VNC. Neither needs networking inside the guest.
:::

:::details What does `--proxy-only` give you that plain `virtctl vnc` doesn't?
It just opens a local port for the VNC connection instead of launching a viewer, so you can use any VNC client, including one on another computer through an SSH tunnel.
:::

:::details Why does `virtctl ssh` not need a Service?
It tunnels to port 22 in the guest through the API server's port-forward subresource, so no port is exposed on the network.
:::

:::details Why did SSH complain about host keys after a restart, and why is turning off the check OK here but not in general?
A container-disk VM starts from a fresh image each time and generates new SSH host keys, so it looks like a different machine. For throwaway lab VMs reached only through the API server that's acceptable. On real servers the check protects you from connecting to an impostor, so keep it on.
:::

### Extra reading (optional, not needed to finish today)
- [Accessing Virtual Machines](https://kubevirt.io/user-guide/user_workloads/accessing_virtual_machines/) in the user guide, section "SSH Access", which also covers adding keys dynamically through the guest agent.

Docs: kvaccess virtctl

## Day 4: Inside the virt-launcher pod
Goal: See how the VM maps onto its launcher pod: containers, resource requests, the libvirt domain and the QEMU process on the host.

:::note
**Outside reading needed today: none.** Everything is on this page.
:::

### Learn (25 min)

#### The problem: a VM in a world built for containers
Kubernetes only knows how to schedule, limit and kill **pods**. It has no idea what a VM is. KubeVirt's trick is to wrap every running VM in an ordinary pod, the **virt-launcher pod**, so that everything Kubernetes already does for pods (scheduling onto a node with enough memory, cgroups, networking, eviction) also works for the VM. Today you open that wrapper and look inside.

#### The analogy: a ship in a bottle
The launcher pod is the bottle; the VM is the ship. Kubernetes handles bottles: it decides which shelf (node) each goes on, and whether there's room. Inside the bottle, a whole ship is built: libvirt and QEMU create a complete virtual computer. Where it breaks down: break the bottle (delete or evict the pod) and the ship doesn't survive on the shelf. The pod is the VM's process boundary, so when the pod dies, the VM dies with it.

#### What's in the bottle
```text virt-launcher-fedora1-xxxxx (one pod per running VMI)
├─ init containers           copy helper binaries and prepare the container disk
├─ compute                   virt-launcher (KubeVirt's agent in the pod)
│                            └─ libvirt (virtqemud)  └─ QEMU  ← the guest's CPUs and RAM live in this process
├─ volumeroot                serves the containerDisk image for the volume called "root"
└─ guest-console-log         (in recent versions) copies the serial console to the pod log
```

The exact helper containers differ between KubeVirt versions and depend on the VM's volumes; `compute` is always there and is the one that matters.

#### Requests: why a 2 GiB VM asks for more than 2 GiB
The scheduler places pods by their **requests**. KubeVirt fills in the `compute` container's requests for you:

| Resource | How KubeVirt works it out | fedora1, roughly |
|---|---|---|
| Memory | `memory.guest` **plus an overhead** for QEMU, libvirt, page tables and video memory | 2 GiB + about 200 to 300 MiB |
| CPU | vCPUs divided by `cpuAllocationRatio` (default 10) | 1 core / 10 = `100m` |

The memory overhead is why a node with "exactly 2 GiB free" can't run a 2 GiB VM. The CPU ratio is why ten 1-vCPU VMs can share one physical core's worth of *requests*: overcommitted, like pods without limits.

#### libvirt's view: a domain
Inside `compute`, libvirt calls each VM a **domain**, named `<namespace>_<vm>`: here `vms_fedora1`. Its **domain XML** is the full hardware description KubeVirt generated from your YAML: every disk, network card, CPU feature and memory setting. When "the VM isn't seeing what I wrote", the domain XML is the place to compare.

#### The host's view: just a process
On the Rocky host, the VM is a process called `qemu-kvm` (or similar), with `guest=vms_fedora1` in its arguments, owned by user `qemu` (uid 107), inside the pod's **cgroup**. A cgroup is the kernel's "box" for limiting and accounting a group of processes; Kubernetes puts each pod in its own. That's how the pod's memory and CPU settings apply to QEMU.

#### Words you just met
| Word | Plain meaning |
|---|---|
| virt-launcher pod | The ordinary pod that hosts one running VMI |
| `compute` container | The container running virt-launcher, libvirt and QEMU |
| Memory overhead | Extra memory KubeVirt requests on top of `memory.guest` for QEMU and friends |
| `cpuAllocationRatio` | How many vCPUs share one CPU of request; default 10 |
| Domain / domain XML | libvirt's name for a VM / its full hardware definition |
| cgroup | The kernel's box that limits and counts a pod's processes |

### Do
1. **List the launcher pod's containers and requests**, and compare with the VM spec:
   ```bash
   POD=$(kubectl -n vms get pod -l vm.kubevirt.io/name=fedora1 -o name); echo $POD
   kubectl -n vms get $POD -o jsonpath='{range .spec.initContainers[*]}init: {.name}{"\n"}{end}{range .spec.containers[*]}{.name}  {.resources.requests}{"\n"}{end}'
   ```
   You should see something like:
   ```text
   pod/virt-launcher-fedora1-7xk2p
   init: container-disk-binary
   init: volumeroot-init
   compute  {"cpu":"100m","ephemeral-storage":"50M","memory":"2294Mi"}
   volumeroot  {"cpu":"1m","ephemeral-storage":"50M","memory":"1M"}
   guest-console-log  {"cpu":"5m","memory":"35M"}
   ```
   Read `compute`: `100m` CPU (1 core ÷ 10) and a memory request a few hundred MiB above the 2048 MiB guest. Your exact numbers and helper names may differ. Work out the overhead (request minus 2048 Mi) and write it in `notes/kubevirt-arch.md`.

2. **See how the pod and VMI point at each other:**
   ```bash
   kubectl -n vms get $POD -o jsonpath='{.metadata.labels}{"\n"}'
   kubectl -n vms get vmi fedora1 -o jsonpath='{.status.nodeName}{" "}{.status.interfaces[0].ipAddress}{"\n"}'
   kubectl -n vms get $POD -o wide
   ```
   The labels include `kubevirt.io: virt-launcher`, `vm.kubevirt.io/name: fedora1` and your own `app: fedora1` (copied from the template). The VMI's node and IP match the pod's NODE and IP columns: the VM *is* that pod, as far as the cluster is concerned.

3. **Look at the libvirt domain from inside `compute`:**
   ```bash
   kubectl -n vms exec $POD -c compute -- virsh list --all
   kubectl -n vms exec $POD -c compute -- virsh dumpxml vms_fedora1 > /tmp/fedora1.xml
   grep -E '<memory|<vcpu|<disk|<source|<target|<interface|<model' /tmp/fedora1.xml
   ```
   You should see:
   ```text
    Id   Name          State
   -----------------------------
    1    vms_fedora1   running
   ```
   and from the `grep`, lines like `<memory unit='KiB'>2097152</memory>` (2 GiB), `<vcpu placement='static'>1</vcpu>`, two `<disk type='file' device='disk'>` entries with `<target dev='vda' bus='virtio'/>` and `vdb`, and an `<interface type='ethernet'>` with `<model type='virtio-non-transitional'/>` or similar. Each line comes from a field you wrote on Day 1. If `virsh` says `failed to connect to the hypervisor`, your KubeVirt runs libvirt in session mode with a non-default socket: check the socket name:

   ```bash
   kubectl -n vms exec $POD -c compute -- ls /var/run/libvirt/
   ```

   then try, with your socket name:

   ```bash
   kubectl -n vms exec $POD -c compute -- virsh -c 'qemu+unix:///session?socket=/var/run/libvirt/virtqemud-sock' list --all
   ```

   Use the domain name that `virsh list` shows if it differs.

4. **Find the QEMU process on the host**, in its cgroup:
   ```bash
   PID=$(pgrep -f 'guest=vms_fedora1' | head -1); echo $PID
   ps -o pid,user,rss,args -p $PID | cut -c1-160
   cat /proc/$PID/cgroup
   kubectl -n vms get $POD -o jsonpath='{.metadata.uid}{"\n"}'
   ```
   You should see a PID, a line like `41235 qemu 1123456 /usr/libexec/qemu-kvm -name guest=vms_fedora1,debug-threads=on ...` (RSS is in KiB, so about 1.1 GiB here: the guest hasn't touched all its RAM yet), and a cgroup path such as `0::/kubepods.slice/kubepods-burstable.slice/kubepods-burstable-pod<uid>.slice/cri-containerd-<id>.scope` (or `/kubepods/burstable/pod<uid>/<id>`, depending on the cgroup driver). The pod UID from the last command appears in that path (with `_` instead of `-` in the systemd form). That's the proof: QEMU lives in the pod's box. `burstable` is the pod's QoS class: it has requests but no matching limits. If `pgrep` prints nothing, run `ps aux | grep -i qemu | grep -v grep` to see the real process name.

5. **Compare three memory numbers:**
   ```bash
   kubectl -n vms top pod
   vssh lab@vm/fedora1 -c 'free -m'
   ```
   You now have: what the guest thinks it has (`free`, total about 1.9 GiB, since the kernel keeps some), what the pod requests (step 1), and what the pod actually uses (`top`, close to QEMU's RSS). Write all three in `notes/kubevirt-arch.md`, with one sentence on why they differ. (`kubectl top` needs metrics-server, which K3s ships; if it says metrics aren't available, wait a minute.)

6. **Break it on purpose: ask for more memory than the node has.** Check what the node can offer, then ask for more:
   ```bash
   kubectl describe node | grep -A6 Allocatable | grep memory
   ```
   Set `memory.guest` in `vm.yaml` to more than that (for example `guest: 200Gi` on a 64 GB host), apply, restart, and look:
   ```bash
   kubectl apply -f apps/vms/fedora1/vm.yaml
   virtctl -n vms restart fedora1
   sleep 15; kubectl -n vms get vm,vmi
   kubectl -n vms get pod -l vm.kubevirt.io/name=fedora1
   kubectl -n vms describe pod -l vm.kubevirt.io/name=fedora1 | sed -n '/Events/,$p'
   ```
   You should see the VM's STATUS as something like `ErrorUnschedulable`, the VMI in phase `Scheduling`, the launcher pod `Pending`, and an event such as `0/1 nodes are available: 1 Insufficient memory.` Exactly the message a too-big pod gets: the scheduler only ever saw a pod. Put `guest: 2Gi` back, apply, and restart it:

   ```bash
   virtctl -n vms restart fedora1
   ```

   Check it's `Running` again.

7. **Commit the notes:**
   ```bash
   git add notes && git commit -m "notes: inside virt-launcher"
   ```

**Break/fix.** Step 6 above: ask for more memory than the node has. Predict which object shows the error first, and what it says.

:::details Break/fix answer (try it first)
The launcher pod stays `Pending` with an `Insufficient memory` scheduling event; the VMI waits in `Scheduling` and the VM reports `ErrorUnschedulable`. Nothing is wrong with the VM definition as such; the scheduler simply can't place a pod whose request (guest memory plus overhead) is bigger than any node's free allocatable memory. Fix: reduce `memory.guest`, apply, restart.
:::

### Check yourself
:::details Why does the launcher pod request more memory than the guest has?
KubeVirt adds an overhead for QEMU, libvirt, page tables and other per-VM costs on top of `memory.guest`, so the node really has room for everything the VM needs.
:::

:::details What's the name of the libvirt domain for a VM, and where does libvirt run?
`<namespace>_<vm>`, here `vms_fedora1`. libvirt runs inside the launcher pod's `compute` container, one per VM, not on the host.
:::

:::details What happens to the guest if the launcher pod is evicted or deleted?
The QEMU process dies with the pod, so the guest is switched off hard. The run strategy then decides whether a new VMI is started (week 26 covers moving VMs safely with live migration instead).
:::

:::details Why does a 1-vCPU VM request only 100m of CPU?
KubeVirt divides vCPUs by `cpuAllocationRatio`, which defaults to 10, so CPU is overcommitted the way pods without limits are.
:::

Docs: kvarch kvvmi

## Day 5: Guest agent and cloud-init in depth
Goal: Use the guest agent to read information from inside the VM, and debug a cloud-init mistake.

:::note
**Outside reading needed today: none.** Everything is on this page.
:::

### Learn (25 min)

#### Two helpers that live inside the guest
KubeVirt sees the VM from the outside: a QEMU process with some disks and a network card. It can't see *inside* the guest operating system on its own. Two programs inside the guest bridge that gap, in opposite directions:

```text
            first boot, one way                       all the time, both ways
KubeVirt ──► cloudinit disk ──► cloud-init        KubeVirt ◄──► virtio-serial ◄──► qemu-guest-agent
            "here's how to set yourself up"                "what OS are you? who's logged in?"
```

- **cloud-init** reads instructions *once*, at boot, and sets the machine up. It's the note taped to the new laptop from Day 1.
- The **QEMU guest agent** (`qemu-guest-agent`) is a small service that keeps running and answers questions from outside through a private virtual serial line (no network needed): OS name and version, logged-in users, filesystems, IP addresses. It's like a receptionist inside the building who can answer the phone. When it's connected, the VMI gets the condition `AgentConnected=True` and its status fills in with guest details.

The agent also makes things *possible*: freezing filesystems so a snapshot is consistent (week 24) and adding SSH keys to a running VM.

#### Cloud-init fails quietly
Cloud-init never stops a VM from booting. If your instructions are wrong, the VM comes up anyway, just without your user, or without your packages. That's convenient and also a trap: "the VM is Running" tells you nothing about whether cloud-init did its job. Three places tell you:

| Where | What it tells you | Needs |
|---|---|---|
| `cloud-init status --long` in the guest | `done` or `error`, plus the error messages | A way in (SSH or a console login) |
| `/var/log/cloud-init.log` and `/var/log/cloud-init-output.log` | Every step, and the output of packages and commands | A way in |
| The serial console during boot (`virtctl console`) | cloud-init's progress lines, warnings, and which SSH keys it installed for which user | Nothing: works even when you can't log in |

You can also check a user data file **before** using it: `cloud-init schema -c <file> --annotate` validates it against cloud-init's rules and points at the bad line. The most common mistake it catches: the first line must be exactly `#cloud-config`. Without it, cloud-init doesn't recognise the file as instructions at all and silently ignores the whole thing.

#### Secrets don't belong in the VM manifest
Today you'll give `lab` a password so you can log in on the serial console (the way in that works when SSH doesn't). A password in `vm.yaml` would end up in git and in the VM object anyone with read access can see. So the user data moves into a Kubernetes **Secret**, and the VM points at it:

```yaml The cloud-init volume, from a Secret (annotated)
        - name: cloudinit
          cloudInitNoCloud:
            secretRef:
              name: fedora1-userdata   # a Secret in the same namespace, with a key named "userdata"
```

A Secret is only base64-encoded, not encrypted, so it protects you from *accidentally publishing* the password (in git, in `kubectl get vm -o yaml`), not from someone who can read Secrets in `vms`. Week 29 encrypts secrets for git; until then, the user data file stays out of the repo.

#### Words you just met
| Word | Plain meaning |
|---|---|
| QEMU guest agent | Service inside the guest that answers KubeVirt's questions about the OS |
| `AgentConnected` | VMI condition: the guest agent is talking to KubeVirt |
| `cloud-init status --long` | Inside the guest: did cloud-init finish, and with what errors? |
| `cloud-init schema` | Validates a user data file and shows the broken line |
| `secretRef` | Take the cloud-init user data from a Secret instead of the manifest |
| `chpasswd` | Cloud-init section that sets user passwords |

### Do
1. **Check the agent is connected, and ask it questions.** jq formats JSON nicely; install it if you don't have it (`sudo dnf install -y jq`):
   ```bash
   kubectl -n vms get vmi fedora1 -o jsonpath='{range .status.conditions[*]}{.type}={.status}{"\n"}{end}'
   virtctl -n vms guestosinfo fedora1 | jq '.os'
   virtctl -n vms userlist fedora1
   virtctl -n vms fslist fedora1 | jq '.items[] | {mountPoint, fileSystemType, totalBytes}'
   ```
   You should see `AgentConnected=True` among the conditions, then something like:
   ```text
   {
     "name": "Fedora Linux",
     "kernelRelease": "6.x.y-200.fc4x.x86_64",
     "version": "4x (Cloud Edition)",
     "prettyName": "Fedora Linux 4x (Cloud Edition)",
     "versionId": "4x",
     "id": "fedora"
   }
   ```
   The user list is probably empty unless you're logged in somewhere (run it again while a `vssh` session is open in another terminal: `lab` appears). The filesystem list shows `/` as `btrfs` or `xfs` with its size. If `guestosinfo` fails with an error like `VMI does not have guest agent connected`, the agent isn't running: check the next step.

2. **Check cloud-init inside the guest:**
   ```bash
   vssh lab@vm/fedora1 -c 'cloud-init status --long; systemctl is-active qemu-guest-agent'
   ```
   You should see roughly:
   ```text
   status: done
   extended_status: done
   boot_status_code: enabled-by-generator
   detail: DataSourceNoCloud [seed=/dev/vdb]
   errors: []
   recoverable_errors: {}
   active
   ```
   `status: done` and empty `errors` means every instruction ran. `seed=/dev/vdb` is the cloudinit disk from your manifest. (Field names vary a little with the cloud-init version.)

3. **Move the user data into a Secret, with a console password.** Write the file **outside the repo**, in your home folder, and generate a password:
   ```bash
   PW=$(openssl rand -base64 12); echo "lab console password: $PW"   # write it in your password manager
   ```
   Create `~/fedora1-userdata.yaml` from the reference solution below, with your public key and `$PW`'s value in place of the placeholders. Validate it before using it, inside fedora1 (which has cloud-init):
   ```bash
   virtctl -n vms scp -i ~/.ssh/id_ed25519 ~/fedora1-userdata.yaml lab@vm/fedora1:/tmp/ud.yaml
   vssh lab@vm/fedora1 -c 'cloud-init schema -c /tmp/ud.yaml --annotate; rm /tmp/ud.yaml'
   ```
   You should see `Valid schema /tmp/ud.yaml` (or similar). Then create the Secret, switch the VM's volume to `secretRef` (replace the whole `cloudInitNoCloud:` block in `vm.yaml` with the annotated one above), apply and restart:
   ```bash
   kubectl -n vms create secret generic fedora1-userdata --from-file=userdata=$HOME/fedora1-userdata.yaml
   kubectl apply -f apps/vms/fedora1/vm.yaml
   virtctl -n vms restart fedora1
   ```
   As a safety net, add `*userdata*.yaml` to the repo's `.gitignore`, so a copy can never be committed by accident.

4. **Log in on the serial console.**
   ```bash
   sleep 60; virtctl -n vms console fedora1
   ```
   Press Enter to get a fresh `fedora1 login:` prompt, log in as `lab` with your password, run `hostname; id`, then `exit`, and leave with `Ctrl+]`. You now have a way in that needs neither the network nor SSH keys. If the login is refused, check `lock_passwd: false` is in your file (without it, the account's password is locked), then delete the Secret, create it again and restart the VM:

   ```bash
   kubectl -n vms delete secret fedora1-userdata
   kubectl -n vms create secret generic fedora1-userdata --from-file=userdata=$HOME/fedora1-userdata.yaml
   virtctl -n vms restart fedora1
   ```

5. **Break it: a user data file without its header.** Make a throwaway VM in `/tmp` (not in git) whose user data has no `#cloud-config` line:
   ```bash
   sed -e 's/name: fedora1$/name: fedora-bad/' -e 's/app: fedora1$/app: fedora-bad/' \
       -e 's/name: fedora1-userdata/name: fedora-bad-userdata/' apps/vms/fedora1/vm.yaml > /tmp/fedora-bad.yaml
   grep -v '^#cloud-config' ~/fedora1-userdata.yaml | sed 's/hostname: fedora1/hostname: fedora-bad/' > /tmp/bad-userdata.yaml
   kubectl -n vms create secret generic fedora-bad-userdata --from-file=userdata=/tmp/bad-userdata.yaml
   kubectl apply -f /tmp/fedora-bad.yaml        # starts at once: the copy says runStrategy: Always
   sleep 90; kubectl -n vms get vm fedora-bad
   vssh lab@vm/fedora-bad -c hostname
   ```
   You should see the VM `Running`, but SSH fails with `Permission denied (publickey...)`. Now diagnose without logging in, from the serial output:
   ```bash
   kubectl -n vms logs -l vm.kubevirt.io/name=fedora-bad -c guest-console-log --tail=-1 | grep -i -E 'ci-info|cloud-init|warn' | head -20
   ```
   If there's no `guest-console-log` container in your version, watch a fresh boot on the console instead:

   ```bash
   virtctl -n vms restart fedora-bad
   virtctl -n vms console fedora-bad
   ```

   Compare with fedora1's output from the same command. In the good boot you'll see a table like `ci-info: ... Authorized keys from /home/lab/.ssh/authorized_keys for user lab`; in the bad one there's nothing for `lab` (maybe `no authorized SSH keys fingerprints found for user fedora`), and possibly a warning such as `Unhandled non-multipart (text/x-not-multipart) userdata`. The guest agent isn't connected either, because the package was never installed. Check the conditions; there's no `AgentConnected`:

   ```bash
   kubectl -n vms get vmi fedora-bad -o jsonpath='{.status.conditions[*].type}'
   ```

   Everything in the file was ignored. Prove the cause with the validator:
   ```bash
   virtctl -n vms scp -i ~/.ssh/id_ed25519 /tmp/bad-userdata.yaml lab@vm/fedora1:/tmp/bad.yaml
   vssh lab@vm/fedora1 -c 'cloud-init schema -c /tmp/bad.yaml --annotate'
   ```
   You should see an error saying the file needs to begin with `#cloud-config`. Clean up:

   ```bash
   kubectl -n vms delete vm fedora-bad
   kubectl -n vms delete secret fedora-bad-userdata
   rm /tmp/bad-userdata.yaml /tmp/fedora-bad.yaml
   ```

   Note the lesson in `notes/mistakes.md`.

6. **Break it again: stop the guest agent.**
   ```bash
   vssh lab@vm/fedora1 -c 'sudo systemctl stop qemu-guest-agent'
   sleep 20
   kubectl -n vms get vmi fedora1 -o jsonpath='{range .status.conditions[*]}{.type}={.status}{"\n"}{end}'
   virtctl -n vms guestosinfo fedora1
   ```
   You should see `AgentConnected` gone (or `False`) and `guestosinfo` fail with an error about the guest agent not being connected. The VM itself is fine (SSH still works); only the inside view is lost. Start it again:

   ```bash
   vssh lab@vm/fedora1 -c 'sudo systemctl start qemu-guest-agent'
   ```

   Wait 20 seconds and check `AgentConnected=True` is back.

7. **Commit.** Check that no user data file is staged, then commit:
   ```bash
   git status --short
   git add apps .gitignore notes && git commit -m "feat: fedora1 user data from a secret"
   ```
   `git status` should show `vm.yaml`, `.gitignore` and your notes, and nothing with `userdata` in its name.

:::details Stuck? Reference solution (write yours first)
```yaml ~/fedora1-userdata.yaml (not in git)
#cloud-config
hostname: fedora1
users:
  - default
  - name: lab
    sudo: ALL=(ALL) NOPASSWD:ALL
    shell: /bin/bash
    lock_passwd: false              # allow password login (console)
    ssh_authorized_keys:
      - ssh-ed25519 AAAA...your-public-key... you@rocky
chpasswd:
  expire: false                     # don't force a change at first login
  users:
    - name: lab
      password: use-your-generated-password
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
:::details Which condition tells you the guest agent is connected?
`AgentConnected=True` on the VMI.
:::

:::details Where would you look first if a cloud-init user wasn't created?
If you can get in another way: `cloud-init status --long` and `/var/log/cloud-init.log` in the guest. If you can't: the serial console output during boot (the `ci-info` lines show which keys were installed for which user). And validate the file with `cloud-init schema`.
:::

:::details What does cloud-init do with user data that doesn't start with `#cloud-config`?
It doesn't recognise it as cloud-config, so it ignores the whole file. The VM still boots, just without any of your settings.
:::

:::details Why put user data in a Secret, and what does that not protect against?
It keeps the password out of git and out of the VM object. It doesn't protect against anyone who can read Secrets in the namespace, because Secrets are only base64-encoded.
:::

Docs: cloudinit kvstartup kvaccess

## Day 6 (weekend): VMs from git, and two VMs talking
Goal: Manage the VM with Kustomize, delete and recreate it from git, and connect two VMs over the pod network. Allow about 3 hours.

:::note
**Outside reading needed today: none.** You've met every piece this week; Kustomize is from phase 1.
:::

### Learn (15 min)

#### What it takes to get a VM back
A container-disk VM keeps nothing on its disk between boots, so everything that makes fedora1 *fedora1* is in these three pieces:

| Piece | Where it lives | In git? |
|---|---|---|
| The VM definition (`vm.yaml`) | `apps/vms/fedora1/` | Yes |
| The cloud-init user data (password, key, packages) | the Secret `fedora1-userdata`, made from `~/fedora1-userdata.yaml` | **No** (until week 29 encrypts secrets) |
| The disk image | `quay.io/containerdisks/fedora:latest` | Referenced by name |

So "rebuild from git" today means: recreate the Secret from your file, then `kubectl apply -k`. Order matters, as the break/fix shows. Next week's persistent disks add a fourth piece, the data on the disk, which git can't hold at all.

#### One base, two VMs
For a second VM you could copy `vm.yaml` and edit it. Then every later fix has to be made twice. Kustomize lets `fedora2` *reuse* fedora1's folder and change only what differs, with a **JSON patch**: a list of precise edits, each one "at this path, replace the value with this".

```yaml apps/vms/fedora2/kustomization.yaml (annotated)
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - ../fedora1                       # start from fedora1's kustomization
patches:
  - target: {kind: VirtualMachine, name: fedora1}
    patch: |-
      - op: replace
        path: /metadata/name         # the VM's name
        value: fedora2
      - op: replace
        path: /metadata/labels/app
        value: fedora2
      - op: replace
        path: /spec/template/metadata/labels/app   # label on the VMI and launcher pod
        value: fedora2
      - op: replace
        path: /spec/template/spec/volumes/1/cloudInitNoCloud/secretRef/name
        value: fedora2-userdata      # volumes[1] is "cloudinit" (volumes[0] is "root")
```

Paths count list items from 0, so `volumes/1` is the second volume. If your `vm.yaml` lists the volumes in a different order, adjust the number.

#### VMs on the pod network
Each VM's address is its launcher pod's IP (masquerade, Day 1). So VMs reach each other, and pods reach VMs, exactly the way pods reach pods: by IP, across nodes, with no extra setup. The catch: that IP changes every time the VM restarts, because it's a new pod. A name that stays put needs a Service, which is week 25.

#### Words you just met
| Word | Plain meaning |
|---|---|
| JSON patch | A list of precise edits (`op`, `path`, `value`) applied to an object |
| `target` | Which object in the Kustomize build a patch applies to |
| `FailedMount` | Pod event: kubelet couldn't attach a volume, for example a missing Secret |
| Banner | The first line a server sends; `SSH-2.0-OpenSSH_...` proves an SSH server answered |

### Do
1. **Put fedora1 under Kustomize.**
   ```bash
   cd ~/k8s-lab
   cat > apps/vms/fedora1/kustomization.yaml <<'EOF'
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   resources:
     - vm.yaml
   EOF
   kubectl diff -k apps/vms/fedora1 && echo "cluster matches git"
   ```
   You should see `cluster matches git`. If `kubectl diff` prints a difference, read it: usually `runStrategy` changed by a `virtctl` command. Fix the file or the cluster so they agree.

2. **Delete fedora1 and rebuild it from git, timing it.**
   ```bash
   kubectl -n vms delete vm fedora1
   kubectl -n vms delete secret fedora1-userdata
   date +%T
   kubectl -n vms create secret generic fedora1-userdata --from-file=userdata=$HOME/fedora1-userdata.yaml
   kubectl apply -k apps/vms/fedora1
   until vssh lab@vm/fedora1 -c hostname 2>/dev/null; do sleep 5; done; date +%T
   ```
   You should see the loop end by printing `fedora1`, then the second time. Usually one to three minutes: most of it is boot and cloud-init installing the guest agent. Write the time in `notes/week-23.md`. If the loop runs for more than five minutes, press Ctrl+C and check `kubectl -n vms get vm,vmi,pods` and the console.

3. **Write the rebuild steps as a script**, so the order is never left to memory:
   ```bash apps/vms/fedora1/apply.sh
   #!/bin/bash
   # Recreate fedora1 from git. The user data file lives outside the repo.
   set -euo pipefail
   kubectl -n vms create secret generic fedora1-userdata \
     --from-file=userdata=$HOME/fedora1-userdata.yaml --dry-run=client -o yaml | kubectl apply -f -
   kubectl apply -k "$(dirname "$0")"
   ```
   `--dry-run=client -o yaml | kubectl apply -f -` is the trick for "create or update" with `create secret`, so the script can run twice without an `AlreadyExists` error. Make it executable and run it once:

   ```bash
   chmod +x apps/vms/fedora1/apply.sh
   apps/vms/fedora1/apply.sh
   ```

   You should see `secret/fedora1-userdata configured` (or `unchanged`) and `virtualmachine.kubevirt.io/fedora1 unchanged`.

4. **Create fedora2 from the same base.** Make its user data (same as fedora1's but with its own hostname), then the overlay:
   ```bash
   sed 's/hostname: fedora1/hostname: fedora2/' ~/fedora1-userdata.yaml > ~/fedora2-userdata.yaml
   kubectl -n vms create secret generic fedora2-userdata --from-file=userdata=$HOME/fedora2-userdata.yaml
   mkdir -p apps/vms/fedora2
   ```
   Type the annotated `apps/vms/fedora2/kustomization.yaml` from Learn, then check and apply:
   ```bash
   kubectl kustomize apps/vms/fedora2 | grep -E '^  name:|app:|secretRef' -A1 | head -20
   kubectl apply -k apps/vms/fedora2
   kubectl -n vms get vm
   ```
   You should see the build show `name: fedora2`, `app: fedora2` and `name: fedora2-userdata`, then two VMs, both heading for `Running`. If Kustomize says `no matches for Id VirtualMachine...fedora1`, the target name doesn't match; if it says a path doesn't exist, check the `volumes/1` index against your `vm.yaml`.

5. **Make the two VMs talk.** Get both addresses, then test from inside fedora1:
   ```bash
   kubectl -n vms get vmi -o wide
   F2=$(kubectl -n vms get vmi fedora2 -o jsonpath='{.status.interfaces[0].ipAddress}'); echo $F2
   until vssh lab@vm/fedora2 -c hostname 2>/dev/null; do sleep 5; done
   vssh lab@vm/fedora1 -c "ping -c 3 $F2; ssh-keyscan -T 5 $F2 2>/dev/null | head -1"
   ```
   You should see two VMIs with IPs from `10.42.0.0/16` (the K3s pod network), then three ping replies (`64 bytes from 10.42.x.y: icmp_seq=1 ...`) and a line like `10.42.x.y ssh-ed25519 AAAAC3...`: fedora2's SSH server answered fedora1. `ssh-keyscan` fetches the host key without logging in, so you don't need a private key inside fedora1. (If ping gets no replies but the keyscan works, ICMP is being dropped somewhere along the path, which is harmless here; TCP is what matters.)

6. **Reach a VM from an ordinary pod:**
   ```bash
   kubectl -n vms run t --rm -it --restart=Never --image=busybox:1.36 -- sh -c "echo | nc -w 3 $F2 22"
   ```
   You should see `SSH-2.0-OpenSSH_9.x` (the SSH banner), then `pod "t" deleted`. A pod and a VM talk exactly like two pods. If it hangs and prints nothing, check for NetworkPolicies in `vms` (`kubectl -n vms get networkpolicy`).

7. **Prove the IP isn't stable.** Restart fedora2 and look again:
   ```bash
   virtctl -n vms restart fedora2
   sleep 60; kubectl -n vms get vmi fedora2 -o jsonpath='{.status.interfaces[0].ipAddress}{"\n"}'; echo "was $F2"
   ```
   You'll usually see a different address. Anything that had `$F2` written down is now talking to nobody. That's why week 25 adds Services.

8. **Tidy the notes**: the run strategy table, access methods, launcher notes, the rebuild time and today's findings, in `notes/week-23.md`. Check no user data file is in the repo; this prints nothing when all is well:

   ```bash
   git status --short | grep -i userdata
   ```

9. **Commit, push, open a pull request and merge:**
   ```bash
   git add apps notes && git commit -m "notes: week 23 first vms" && git push -u origin phase-06/week-23-first-vms
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

**Break/fix.** Delete fedora1 and its Secret, then apply the VM **without** recreating the Secret first. Predict where the error shows up, then try it:
```bash
kubectl -n vms delete vm fedora1 && kubectl -n vms delete secret fedora1-userdata
kubectl apply -k apps/vms/fedora1
sleep 30; kubectl -n vms get vm,vmi,pods
kubectl -n vms describe pod -l vm.kubevirt.io/name=fedora1 | sed -n '/Events/,$p'
```

:::details Break/fix answer (try it first)
The VM is accepted (nothing checks that the Secret exists at apply time) and goes to `Starting`, but the launcher pod sticks in `ContainerCreating` with an event like `MountVolume.SetUp failed for volume ... : secret "fedora1-userdata" not found` (the exact wording and volume name vary). The user data is mounted into the launcher pod as a Secret volume, so it's a plain pod problem again. Fix: run `apps/vms/fedora1/apply.sh`, which creates the Secret first; kubelet retries the mount and the VM starts on its own. That's why the script puts the Secret before the VM.
:::

### Check yourself
:::details How long does it take to get fedora1 back from git after deleting it?
Your own number, usually one to three minutes, mostly boot time and cloud-init installing packages.
:::

:::details What part of the VM's state is not in git?
The user data with the password (in `~/fedora1-userdata.yaml` and the Secret), and anything written inside the guest since boot (which a container disk loses anyway).
:::

:::details Why does fedora2's kustomization patch the `secretRef` name?
Each VM's user data sets its own hostname, so each needs its own Secret. Without the patch, fedora2 would use fedora1's Secret and call itself fedora1.
:::

:::details Why is reaching a VM by IP not good enough?
The IP belongs to the launcher pod and changes every time the VM restarts. A Service (week 25) gives a stable name and address.
:::

Docs: kvvm kust kvaccess
