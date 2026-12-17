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
   You should see `Failed to pull image "quay.io/containerdisks/fedora:does-not-exist": ... not found`. The lesson: a VM's problems are often plain pod problems, so read the launcher pod's events. Put the tag back to `latest`, apply, and `virtctl -n vms restart fedora1`.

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

That's why yesterday's `start` changed your live VM to `Always`. If your git file says something different, the next `kubectl apply` wins. You'll check these rules yourself in step 5; behaviour has shifted a little between versions, so trust what your cluster does.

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
   virtctl -n vms start fedora1 2>/dev/null; kubectl -n vms wait vmi fedora1 --for condition=Ready --timeout=5m; sleep 30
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
   Record each in a table in `notes/week-23.md`. `virtctl start` prints an error if the VM is already running; `2>/dev/null` hides that.

5. **Break it on purpose: kill the launcher pod.** This simulates a crash. With `Always`:
   ```bash
   kubectl -n vms patch vm fedora1 --type=merge -p '{"spec":{"runStrategy":"Always"}}'
   virtctl -n vms start fedora1 2>/dev/null; kubectl -n vms wait vmi fedora1 --for condition=Ready --timeout=5m
   kubectl -n vms delete pod -l vm.kubevirt.io/name=fedora1
   kubectl -n vms get vmi -w
   ```
   You should see the VMI go `Failed` and disappear, then a new VMI `fedora1` appear and reach `Running`. `Ctrl+C` to stop watching. Repeat with `Manual`: the VM stays stopped. Add both rows to your table: crash under `Always` restarts, under `Manual` stays down.

6. **See what `virtctl stop` does to the strategy.**
   ```bash
   kubectl -n vms patch vm fedora1 --type=merge -p '{"spec":{"runStrategy":"Always"}}'
   virtctl -n vms start fedora1 2>/dev/null
   virtctl -n vms stop fedora1
   kubectl -n vms get vm fedora1 -o jsonpath='{.spec.runStrategy}{"\n"}'
   virtctl -n vms start fedora1
   kubectl -n vms get vm fedora1 -o jsonpath='{.spec.runStrategy}{"\n"}'
   ```
   You should see `Halted` after the stop and `Always` after the start. The buttons edit the spec. So the source of truth must be git: your file says `Always` (from Day 1 step 5), so apply it to be sure the live VM matches: `kubectl apply -f apps/vms/fedora1/vm.yaml`.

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
   It prints something like `{"port":5901}` and keeps running. On your own computer, open a tunnel with `ssh -L 5901:127.0.0.1:5901 you@rocky-host` and point any VNC client at `localhost:5901`. Stop the proxy with `Ctrl+C`. If `--port` is rejected, leave it off and use the port it prints.

3. **SSH with virtctl, and copy a file.**
   ```bash
   vssh lab@vm/fedora1 -c 'hostname; ip -4 a show eth0'
   echo hello > /tmp/hello.txt
   virtctl -n vms scp -i ~/.ssh/id_ed25519 /tmp/hello.txt lab@vm/fedora1:/tmp/
   vssh lab@vm/fedora1 -c 'cat /tmp/hello.txt'
   ```
   You should see `fedora1`, an `eth0` address such as `inet 10.0.2.2/24` (the private NAT address inside the pod, not the pod IP; week 25 explains), and finally `hello`. `vssh` is the function you made on Day 2. `virtctl scp` may ask you to confirm the host key, because it doesn't use your function's options; answer `yes`.

4. **Plain ssh through a proxy command.** Add the annotated block above to `~/.ssh/config` (create the file if it doesn't exist, then `chmod 600 ~/.ssh/config`). Then:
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
