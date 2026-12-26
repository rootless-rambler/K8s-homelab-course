---
week: 8
phase: 3
title: Build a cluster by hand
short: Build a cluster by hand
cluster: lab-kubeadm
branch: phase-03/week-08-kubeadm
summary: Create the VMs, install containerd, run `kubeadm init`, install a CNI plugin and join two workers. Then explore the certificates in `/etc/kubernetes/pki`, the static pod manifests and the kubelet configuration.
lede: This week you build lab-kubeadm from scripts in your repo: three Rocky Linux VMs, containerd, kubeadm, Calico, and two workers. Then you take it apart with your eyes to see where every piece lives, and rebuild it once against the clock.
links: kinst kinit cri cni
---
Six sessions: five evenings of about 2 hours and a longer weekend session. From now until week 15, almost all work happens on lab-kubeadm, the cluster you build this week.

Until now K3s has done the hard part for you: one install command and a cluster appeared. This week you build a cluster the long way, the way the CKA exam expects you to know it: you make the virtual machines, prepare each one, start the control plane with `kubeadm`, add networking, and join the workers. Then you open up the files it made, so nothing about the control plane is a mystery. The days have the same shape as before: **Learn** (read it first), **Do** (steps with what you should see), **Check yourself** (answers hidden until you click). If a day needs you to read something on another website, a bold box at the top of the day says so.

:::note
**Which Kubernetes version?** The examples use Kubernetes v1.36 so that week 10 can upgrade to v1.37, the version the CKA exam ran when this page was written. **Outside check, once, before day 2:** open the Linux Foundation's CKA page (training.linuxfoundation.org, search "CKA") and find the Kubernetes version the exam currently uses. If it has moved on, build one minor version below it (for example v1.37 if the exam is on v1.38) and use that number wherever this page says v1.36, so your week 10 upgrade lands on the exam's version.
:::

### Lab plan
Every number here comes from the [Homelab baseline](#baseline) page.

| Machine | Address | vCPU | RAM | Disk | Role |
|---|---|---|---|---|---|
| `cp1` | 192.168.122.11 | 2 | 4 GB | 40 GB | Control plane (the "brain") |
| `worker1` | 192.168.122.21 | 4 | 16 GB | 60 GB | Runs your pods |
| `worker2` | 192.168.122.22 | 4 | 16 GB | 60 GB | Runs your pods |
| `lb1`, `cp2`, `cp3` | .10, .12, .13 | | | | Not yet: week 9 |

- Network: libvirt's `default` NAT network, 192.168.122.0/24, with the host at 192.168.122.1.
- `cp.lab` is the name every client uses to reach the API server. It points at `cp1` now and moves to a load balancer in week 9, which is why `kubeadm init` uses it from day one.
- Pod network 10.244.0.0/16 and Service network 10.96.0.0/12, so nothing overlaps the libvirt network or your home LAN.
- If your host has 32 GB of RAM, give each worker 8 GB (8192 MiB) instead of 16 GB.

### This week's git habit
- Work on the branch `phase-03/week-08-kubeadm`, created on day 1.
- Everything that makes a VM or a node goes in `infra/`: if a machine cannot be rebuilt from the repo, you don't really have it.
- End every day with a commit (`feat:`, `fix:` or `notes:` prefix). Day 6 pushes, opens a pull request and merges it.
- Never commit a kubeconfig. `admin.conf` is the key to the whole cluster.

## Day 1: Create the VMs from scripts
Goal: Three Rocky Linux 10 VMs with fixed addresses and your SSH key, created by a script in `infra/` that you can run again any time.

:::note
**Outside reading needed today: one quick check, only if the download fails.** Step 2 downloads the Rocky Linux 10 cloud image from a fixed URL. If that file name has changed, open `https://dl.rockylinux.org/pub/rocky/10/images/x86_64/` in a browser and copy the name of the file that contains `GenericCloud-Base` and ends in `.qcow2`. Everything else is on this page.
:::

### Learn (25 min)

#### The problem: you need machines you can throw away
A kubeadm cluster lives on real (or virtual) machines. You will break these machines on purpose many times in the next weeks, and you will rebuild them for the exam rehearsals. Installing Rocky Linux by hand, clicking through an installer three times, would take an hour and would come out slightly different each time. You want a machine to appear from one command, in under a minute, identical every time.

Three ingredients make that possible: a **cloud image**, a **cloud-init** file and a **DHCP reservation**. Today you put all three in a script.

#### The analogy: a flat-pack house
Think of building a street of identical flat-pack houses.
- The **cloud image** is the factory-made shell: Rocky Linux already installed, but with no name, no owner and no keys. Everyone downloads the same one.
- **cloud-init** is the note taped to the front door: "this house is called cp1, the owner is `lab`, here is their key, please also install vim and jq." A small program inside the image reads that note on the very first boot and does what it says.
- The **DHCP reservation** is the street address the council has promised to this house: whenever a house with this exact door number (MAC address) asks "where do I live?", the answer is always 192.168.122.11.

Where the analogy breaks: real houses aren't built on top of each other. VM disks are, which is the next idea.

#### Copy-on-write overlays: one shell, many houses
The cloud image is about 1 GB. Copying it for each VM would waste space and time. Instead, each VM gets an **overlay** disk: a tiny file that says "start from `rocky10-base.qcow2`, and store only what I change." Reads of untouched data come from the base; writes go into the overlay. A new overlay is a few hundred kilobytes and takes a second to create. **qcow2** ("QEMU copy-on-write, version 2") is the disk format that can do this.

```text How one VM's disk works
rocky10-base.qcow2  (read-only, shared by every VM)
   ├── cp1.qcow2      (only cp1's changes)
   ├── worker1.qcow2  (only worker1's changes)
   └── worker2.qcow2  (only worker2's changes)
```

Never edit or delete the base image while VMs use it: every overlay depends on it.

#### The tools, one line each
- **KVM** is the part of the Linux kernel that runs virtual machines at full speed. **QEMU** is the program that pretends to be the PC hardware around them.
- **libvirt** is the manager that keeps the list of VMs and virtual networks. **`virsh`** is its command line: `virsh list`, `virsh start`, `virsh destroy` (which means "pull the power plug", not "delete").
- **`virt-install`** creates a new VM. `--import` means "the disk already has an OS on it, just boot it", and `--cloud-init user-data=FILE` hands it the note for the front door.
- **`--cpu host-passthrough`** shows the guest your real CPU model. Rocky Linux 10 needs a modern CPU feature level (x86-64-v3) and refuses to boot on the plain default virtual CPU. KubeVirt in later weeks also needs it, to run VMs inside these VMs.
- The libvirt **`default` network** is a private network inside your host (192.168.122.0/24, bridge `virbr0`) with NAT to the internet. libvirt runs a small DHCP server on it, and a **reservation** in that server pins a MAC address to an IP.

#### The cloud-init file, annotated
This is the template you will write. `__NAME__` and `__SSHKEY__` are placeholders that the script swaps for real values.

```yaml infra/cloud-init/user-data.tmpl, annotated
#cloud-config                 # first line must be exactly this, or cloud-init ignores the file
hostname: __NAME__            # the VM's short name, e.g. cp1
fqdn: __NAME__.lab            # its full name
users:
  - name: lab                 # the user you will SSH in as
    groups: wheel             # wheel = allowed to use sudo on Rocky
    sudo: ALL=(ALL) NOPASSWD:ALL   # sudo without a password (fine for a lab, never for production)
    shell: /bin/bash
    ssh_authorized_keys:
      - __SSHKEY__            # your public key, so ssh lab@cp1 works with no password
package_update: true          # run a dnf update on first boot
packages: [vim-enhanced, bash-completion, tar, jq, nfs-utils, iproute-tc]   # extra tools
```

#### What the script does, in order
1. Refuse to run if a VM with that name already exists (so you can't overwrite a live disk).
2. Create the overlay disk on top of the base image.
3. Fill in the cloud-init template for this VM.
4. Add a DHCP reservation: MAC `52:54:00:6b:00:NN` gets 192.168.122.NN, where NN is the last number of the address written in hex (11 becomes `0b`).
5. Run `virt-install` to define and boot the VM.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Cloud image | A ready-installed OS disk with no identity, made to be configured on first boot |
| cloud-init | The program inside the image that reads your config on first boot |
| qcow2 overlay | A small disk file that stores only the changes on top of a shared base disk |
| libvirt / `virsh` | The VM manager and its command line |
| DHCP reservation | A rule that always gives one MAC address the same IP |
| MAC address | The hardware "door number" of a network card |
| NAT | Your host shares its internet connection with the VMs, like a home router |

### Do
1. **Start the branch and install the virtualisation tools** on the Rocky host. Rocky uses libvirt's *modular* daemons: one small service per job (VMs, networks, storage) instead of one big `libvirtd`, each started on demand by a "socket":
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-03/week-08-kubeadm
   sudo dnf install -y qemu-kvm libvirt virt-install guestfs-tools
   for d in qemu network storage nodedev secret interface nwfilter; do sudo systemctl enable --now virt${d}d.socket; done
   sudo virsh net-autostart default; sudo virsh net-start default 2>/dev/null; sudo virsh net-list
   sudo virt-host-validate qemu
   ```
   You should see the `default` network listed as active and autostarting:
   ```text Expected output, roughly
    Name      State    Autostart   Persistent
   --------------------------------------------
    default   active   yes         yes
   ```
   `virt-host-validate` prints one line per check, each ending in `PASS`, `WARN` or `FAIL`. `PASS` for "hardware virtualization" and "/dev/kvm exists" is what matters. A `WARN` about IOMMU is normal and harmless here. If `/dev/kvm` fails, virtualisation is switched off in your BIOS/UEFI settings. If one of the sockets in the loop says "Unit ... not found", that daemon doesn't exist in your version (`virtinterfaced` is the likely one); it isn't needed, carry on.

2. **Download the base image and make sure you have an SSH key:**
   ```bash
   sudo curl -L -o /var/lib/libvirt/images/rocky10-base.qcow2 \
     https://dl.rockylinux.org/pub/rocky/10/images/x86_64/Rocky-10-GenericCloud-Base.latest.x86_64.qcow2
   sudo qemu-img info /var/lib/libvirt/images/rocky10-base.qcow2 | head -5
   [ -f ~/.ssh/id_ed25519 ] || ssh-keygen -t ed25519 -N '' -f ~/.ssh/id_ed25519
   ```
   `qemu-img info` should say `file format: qcow2` and a `disk size` of several hundred MB. If it says `file format: raw` and the size is a few KB, you downloaded an error page instead of the image: fix the file name as the box at the top of the day explains.

3. **Write the cloud-init template and the hosts file into the repo.** Type the template from the annotated version above (comments optional) into `infra/cloud-init/user-data.tmpl`. Then the hosts file, which is the phone book for the whole lab:
   ```text infra/hosts
   192.168.122.10 lb1
   192.168.122.11 cp1 cp.lab
   192.168.122.12 cp2
   192.168.122.13 cp3
   192.168.122.21 worker1
   192.168.122.22 worker2
   ```
   `lb1`, `cp2` and `cp3` don't exist yet; listing them now saves editing later.

4. **Write `infra/create-vm.sh`.** It takes a name, vCPUs, memory in MiB, disk in GB and the last number of the IP:
   ```bash infra/create-vm.sh
   #!/bin/bash
   # usage: infra/create-vm.sh NAME VCPUS RAM_MIB DISK_GB OCTET
   set -euo pipefail                      # stop at the first error or unset variable
   NAME=$1 CPUS=$2 RAM=$3 DISK=$4 OCT=$5
   DIR=/var/lib/libvirt/images
   MAC=52:54:00:6b:00:$(printf '%02x' "$OCT")   # last octet in hex, e.g. 11 -> 0b
   cd "$(dirname "$0")"                    # run from infra/ so relative paths work
   if sudo virsh dominfo "$NAME" >/dev/null 2>&1; then
     echo "VM $NAME already exists; run destroy-vm.sh first" >&2; exit 1
   fi
   # 1. overlay disk on top of the shared base image
   sudo qemu-img create -q -f qcow2 -F qcow2 -b $DIR/rocky10-base.qcow2 $DIR/$NAME.qcow2 "${DISK}G"
   # 2. this VM's cloud-init file
   sed -e "s/__NAME__/$NAME/" -e "s|__SSHKEY__|$(cat ~/.ssh/id_ed25519.pub)|" \
     cloud-init/user-data.tmpl > /tmp/$NAME-user-data
   # 3. fixed address: this MAC always gets this IP (ignore "already exists" on a rebuild)
   sudo virsh net-update default add ip-dhcp-host \
     "<host mac='$MAC' name='$NAME' ip='192.168.122.$OCT'/>" --live --config 2>/dev/null || true
   # 4. define and boot the VM
   sudo virt-install --name "$NAME" --vcpus "$CPUS" --memory "$RAM" --cpu host-passthrough \
     --disk "$DIR/$NAME.qcow2,bus=virtio" --import \
     --network "network=default,mac=$MAC,model=virtio" \
     --osinfo linux2022 --graphics none --noautoconsole \
     --cloud-init "user-data=/tmp/$NAME-user-data"
   ```
   How to read the `qemu-img` line: `-f qcow2` is the new file's format, `-b` is the backing (base) file, `-F qcow2` is the base file's format, and the last argument is the maximum size the VM sees. `--noautoconsole` means "start it and give me my prompt back" instead of attaching you to the VM's screen.

5. **Create the three VMs and teach the host their names:**
   ```bash
   chmod +x infra/create-vm.sh
   infra/create-vm.sh cp1 2 4096 40 11
   infra/create-vm.sh worker1 4 16384 60 21
   infra/create-vm.sh worker2 4 16384 60 22
   sudo virsh list
   grep -q cp.lab /etc/hosts || cat infra/hosts | sudo tee -a /etc/hosts
   sleep 60; for h in cp1 worker1 worker2; do ssh -o StrictHostKeyChecking=accept-new lab@$h hostname; done
   ```
   Each `create-vm.sh` should end with something like `Domain creation completed.` `virsh list` should show all three as `running`. The final loop should print `cp1`, `worker1`, `worker2`: each VM answering with the name cloud-init gave it. `StrictHostKeyChecking=accept-new` means "trust a host's key the first time you see it", so you aren't asked three yes/no questions.

   If SSH says `Connection refused` or times out, the VM is still booting: wait 30 seconds and try again. If it asks for a password, cloud-init didn't install your key: check the template's `__SSHKEY__` line and that the first line is exactly `#cloud-config`. To watch a VM boot, attach to its serial screen (leave with `Ctrl+]`):
   ```bash
   sudo virsh console cp1
   ```
   To wait until a VM's first boot is finished, run this inside the VM; it prints `status: done`:
   ```bash
   cloud-init status --wait
   ```

6. **Give every VM the same phone book**, so they can find each other by name:
   ```bash
   for h in cp1 worker1 worker2; do
     scp infra/hosts lab@$h:/tmp/hosts && ssh lab@$h 'cat /tmp/hosts | sudo tee -a /etc/hosts >/dev/null'
   done
   ssh lab@worker1 'getent hosts cp.lab cp1 worker2'
   ```
   You should see three lines, with `cp.lab` and `cp1` both on 192.168.122.11.

7. **Write the matching destroy script and test it on a throwaway VM.** `infra/destroy-vm.sh NAME OCTET` must: pull the plug (`virsh destroy`), delete the VM and its disk (`virsh undefine --remove-all-storage`), remove its DHCP reservation, and forget its SSH host key. Try writing it from that list, then compare with the reference below. Test it:
   ```bash
   chmod +x infra/destroy-vm.sh
   infra/create-vm.sh scratch 1 1024 10 99
   infra/create-vm.sh scratch 1 1024 10 99     # break it: run it twice
   infra/destroy-vm.sh scratch 99
   sudo virsh list --all | grep scratch; sudo virsh net-dumpxml default | grep scratch
   ```
   The second `create-vm.sh` should stop with `VM scratch already exists; run destroy-vm.sh first`. That guard is what stops a typo from overwriting the disk of a running VM. After the destroy, both greps should print nothing: no VM and no reservation left behind. A leftover reservation is harmless but untidy; a leftover VM would block the next create.

8. **Commit:**
   ```bash
   git add infra && git commit -m "feat: VM scripts and cloud-init for lab-kubeadm"
   ```

:::details Reference solution: destroy-vm.sh
```bash infra/destroy-vm.sh
#!/bin/bash
# usage: infra/destroy-vm.sh NAME OCTET
set -uo pipefail                      # no -e: carry on if one step has nothing to do
NAME=$1 OCT=$2
MAC=52:54:00:6b:00:$(printf '%02x' "$OCT")
sudo virsh destroy "$NAME" 2>/dev/null            # power off (fails harmlessly if already off)
sudo virsh undefine "$NAME" --remove-all-storage  # delete the VM and its overlay disk
sudo virsh net-update default delete ip-dhcp-host \
  "<host mac='$MAC' name='$NAME' ip='192.168.122.$OCT'/>" --live --config
ssh-keygen -R "$NAME" >/dev/null 2>&1             # forget its SSH host key; a rebuild gets a new one
rm -f /tmp/$NAME-user-data
```
:::

### Check yourself

:::details Why does each VM get a qcow2 overlay instead of a full copy of the image?
An overlay stores only that VM's changes and reads everything else from the shared base image. It takes a second to create and almost no space, so a new VM is cheap. The catch: the base image must never change while overlays depend on it.
:::

:::details What would break later if the VMs got random DHCP addresses?
The hosts file, and every certificate and kubeconfig that refers to a node by address, would be wrong after a rebuild. The reservation ties each VM's fixed MAC to a fixed IP, so `infra/hosts` stays true forever.
:::

:::details Why is `--cpu host-passthrough` needed for Rocky Linux 10 guests?
Rocky Linux 10 needs x86-64-v3 CPU features, which the default virtual CPU doesn't advertise, so the guest would refuse to boot. Passing through the real CPU also exposes the virtualisation flags that nested VMs (KubeVirt) need later.
:::

:::details What does `virsh destroy` actually do?
It pulls the virtual power plug. The VM is still defined and its disk is kept; `virsh start` boots it again. Deleting needs `virsh undefine`.
:::

Extra reading (optional): libvirt's network XML page explains the `<host>` reservation format, and the cloud-init docs list every key you can put in user-data.

Docs: libvirtnet virtinstall cloudinit rockyimg

## Day 2: Prepare the nodes
Goal: Every node has containerd with the systemd cgroup driver, the kernel settings Kubernetes needs, firewalld rules for its role, and kubeadm, kubelet and kubectl pinned to one minor version.

:::note
**Outside reading needed today: none,** as long as you did the version check in the box at the top of the week. Everything you need is on this page.
:::

### Learn (30 min)

#### The problem: a blank VM is not a Kubernetes node
Your VMs boot, but Kubernetes can't run on them yet. A node needs a program that actually runs containers, a few kernel settings switched on, network ports open, and the Kubernetes programs installed at exactly the right version. K3s did all of this silently. kubeadm doesn't: it *checks* each one and refuses to start if anything is missing. Today you write one script that does the whole checklist, so every node is prepared the same way.

#### Who does what on a node
Think of a restaurant kitchen again, like the pizza shop from week 1.
- The **kubelet** is the head chef on this node. It gets orders from the API server ("run this pod here") and makes sure they happen. But it never cooks itself.
- The **container runtime** (here **containerd**) is the line cook who actually starts and stops containers.
- **CRI**, the Container Runtime Interface, is the order ticket format they agree on. Any runtime that reads CRI tickets can work with any kubelet.
- **kubeadm** is the person who sets up the kitchen on opening day: it writes the configuration and certificates, then steps away. It isn't running afterwards.
- **kubectl** is your phone to the API server, as before.

```text Who talks to whom on one node
API server  ──orders──>  kubelet  ──CRI──>  containerd  ──>  runc  ──>  your containers
```

#### The checklist, item by item
1. **Swap off.** Swap is disk pretending to be memory. Kubernetes counts memory to decide where pods fit, and swap makes those numbers lie, so by default the kubelet refuses to start if swap is on. Cloud images usually have none, but the script makes sure.
2. **Two kernel modules.** `overlay` lets containerd stack image layers (the same copy-on-write idea as yesterday's disks). `br_netfilter` makes traffic that crosses a Linux network bridge visible to the firewall rules (iptables/nftables) that kube-proxy and the CNI plugin write.
3. **Three sysctls** (kernel settings). `net.ipv4.ip_forward = 1` lets the node pass packets between pods and the network, like a router. The two `bridge-nf-call` settings switch on the bridge filtering from item 2 for IPv4 and IPv6.
4. **containerd with the systemd cgroup driver.** A **cgroup** (control group) is how Linux puts a fence around a process: "this container may use 512 MB and half a CPU". Two programs can manage those fences, and on a systemd distro like Rocky the right one is `systemd`. The kubelet and containerd must agree. kubeadm configures the kubelet for `systemd`, so containerd's setting `SystemdCgroup = true` must match. (Newer kubelets can also ask containerd which driver it uses and follow it, but setting it explicitly is still the documented way.)
5. **Pinned Kubernetes packages.** The packages come from `pkgs.k8s.io`, which has one repository per minor version (`v1.36`, `v1.37`, ...). The repo file also says `exclude=kubelet kubeadm kubectl ...`, which means "never touch these during a normal `dnf update`". An accidental upgrade of the kubelet on one node is a classic way to break a cluster. You install and upgrade them on purpose by adding `--disableexcludes=kubernetes`.
6. **Firewall ports.** The kubelet listens on 10250 (the API server calls it for logs and exec). Only control planes need 6443 (the API server), 2379-2380 (etcd), 10257 (controller manager) and 10259 (scheduler). Workers need 30000-32767 for NodePort Services. Calico needs 179 (BGP), 4789/udp (VXLAN) and 5473 (Typha). The pod and Service networks go in the `trusted` zone, so traffic from pods isn't blocked.

#### Why the containerd config is rewritten
The `containerd.io` package comes from Docker's repository, and it is set up for Docker, which talks to containerd its own way. Its default `/etc/containerd/config.toml` switches the CRI plugin *off*, so the kubelet would get no answer. The script replaces that file with containerd's full default config (`containerd config default`), which has CRI on, then flips `SystemdCgroup` to `true`.

#### SELinux stays on
The kubeadm docs suggest setting SELinux to permissive. This course keeps it enforcing, because it works for this setup and it is what a real server would run. If a component fails and this shows SELinux denials you can't fix:
```bash
sudo ausearch -m avc -ts recent
```
then setting that one VM to permissive is an acceptable lab fallback:
```bash
sudo setenforce 0
```
Write it in `notes/mistakes.md` if you do.

#### Words you just met

| Word | Plain meaning |
|---|---|
| kubelet | The agent on every node that makes the pods the API server asked for actually run |
| containerd | The container runtime: it starts and stops containers |
| CRI | The standard interface between the kubelet and any container runtime |
| cgroup / cgroup driver | Linux's resource fence for processes / which program manages the fences |
| sysctl | A kernel setting you can change at runtime |
| `pkgs.k8s.io` | The official Kubernetes package repositories, one per minor version |
| Preflight checks | kubeadm's list of "is this node ready?" tests |

### Do
1. **Write the prep script.** Read the comments: each block is one item of the checklist above.
   ```bash infra/node-prep.sh
   #!/bin/bash
   # usage: sudo K8S_MINOR=v1.36 bash node-prep.sh control|worker
   set -euo pipefail
   ROLE=$1; K8S_MINOR=${K8S_MINOR:-v1.36}
   # 1. swap off now and after reboots
   swapoff -a; sed -i '/\sswap\s/ s/^/#/' /etc/fstab
   # 2. kernel modules now and after reboots
   printf 'overlay\nbr_netfilter\n' > /etc/modules-load.d/k8s.conf
   modprobe overlay; modprobe br_netfilter
   # 3. sysctls
   cat > /etc/sysctl.d/k8s.conf <<EOF
   net.bridge.bridge-nf-call-iptables = 1
   net.bridge.bridge-nf-call-ip6tables = 1
   net.ipv4.ip_forward = 1
   EOF
   sysctl --system >/dev/null
   # 4. containerd from the Docker CE repository, with CRI on and the systemd cgroup driver
   dnf install -y dnf-plugins-core
   dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo
   dnf install -y containerd.io
   containerd config default > /etc/containerd/config.toml
   sed -i 's/SystemdCgroup = false/SystemdCgroup = true/' /etc/containerd/config.toml
   systemctl enable --now containerd
   systemctl restart containerd
   # 5. Kubernetes packages, one minor version per repository, excluded from normal updates
   cat > /etc/yum.repos.d/kubernetes.repo <<EOF
   [kubernetes]
   name=Kubernetes
   baseurl=https://pkgs.k8s.io/core:/stable:/${K8S_MINOR}/rpm/
   enabled=1
   gpgcheck=1
   gpgkey=https://pkgs.k8s.io/core:/stable:/${K8S_MINOR}/rpm/repodata/repomd.xml.key
   exclude=kubelet kubeadm kubectl cri-tools kubernetes-cni
   EOF
   dnf install -y kubelet kubeadm kubectl --disableexcludes=kubernetes
   systemctl enable --now kubelet
   echo 'runtime-endpoint: unix:///run/containerd/containerd.sock' > /etc/crictl.yaml
   # 6. firewalld: make sure it runs, trust the pod and Service networks, open this role's ports
   dnf install -y firewalld; systemctl enable --now firewalld
   firewall-cmd --permanent --zone=trusted --add-source=10.244.0.0/16
   firewall-cmd --permanent --zone=trusted --add-source=10.96.0.0/12
   firewall-cmd --permanent --add-port=10250/tcp --add-port=179/tcp --add-port=4789/udp --add-port=5473/tcp
   if [ "$ROLE" = control ]; then
     firewall-cmd --permanent --add-port=6443/tcp --add-port=2379-2380/tcp --add-port=10257/tcp --add-port=10259/tcp
   else
     firewall-cmd --permanent --add-port=10256/tcp --add-port=30000-32767/tcp
   fi
   firewall-cmd --reload
   echo "prepared $(hostname) as $ROLE with $(kubeadm version -o short)"
   ```
   The `cat > file <<EOF ... EOF` blocks write everything between the two `EOF` lines into the file. The `EOF` at the end must be at the start of its line in the real file (no spaces before it).

2. **Run it on each node.** The loop splits `cp1:control` into a name and a role:
   ```bash
   for h in cp1:control worker1:worker worker2:worker; do
     n=${h%%:*}; r=${h##*:}
     scp infra/node-prep.sh lab@$n:/tmp/ && ssh lab@$n "sudo K8S_MINOR=v1.36 bash /tmp/node-prep.sh $r"
   done
   ```
   Each node takes a few minutes and ends with a line like:
   ```text Expected output, roughly
   prepared cp1 as control with v1.36.2
   prepared worker1 as worker with v1.36.2
   prepared worker2 as worker with v1.36.2
   ```
   The patch number (`.2`) will differ; the minor (`1.36`) must be the same on all three. If the script stops early, the last lines before the stop tell you which command failed. A `404` from `pkgs.k8s.io` means the minor version doesn't exist (typo, or too new). An error from `download.docker.com` means that repository doesn't offer your Rocky version yet; check its `rhel` folder in a browser. Running the script a second time on a node is safe.

3. **Look at one prepared node by hand**, so you know what "prepared" looks like:
   ```bash
   ssh lab@cp1
   grep SystemdCgroup /etc/containerd/config.toml
   sudo crictl info | grep -i systemdcgroup
   sysctl net.ipv4.ip_forward net.bridge.bridge-nf-call-iptables
   systemctl status kubelet --no-pager | head -5
   getenforce; sudo firewall-cmd --list-ports
   ```
   You should see:
   ```text Expected output, roughly
               SystemdCgroup = true
         "SystemdCgroup": true,
   net.ipv4.ip_forward = 1
   net.bridge.bridge-nf-call-iptables = 1
   ● kubelet.service - kubelet: The Kubernetes Node Agent
        Loaded: loaded (/usr/lib/systemd/system/kubelet.service; enabled; preset: disabled)
       Drop-In: /usr/lib/systemd/system/kubelet.service.d
                └─10-kubeadm.conf
        Active: activating (auto-restart) (Result: exit-code) since ...
   Enforcing
   10250/tcp 179/tcp 4789/udp 5473/tcp 6443/tcp 2379-2380/tcp 10257/tcp 10259/tcp
   ```
   How to read the kubelet line: `activating (auto-restart)` means it starts, finds no configuration, exits, and systemd starts it again a few seconds later. **That is normal right now.** The configuration it is looking for is written by `kubeadm init` or `kubeadm join` tomorrow.

   If `grep SystemdCgroup` prints nothing at all, your containerd version writes its config differently: open `/etc/containerd/config.toml`, search for `runc.options`, and add `SystemdCgroup = true` under it. Leave the VM with `exit`.

4. **Ask kubeadm itself.** Its preflight checks are the same tests `kubeadm init` will run tomorrow:
   ```bash
   ssh lab@cp1 'sudo kubeadm init phase preflight'
   ```
   You should see `[preflight] Running pre-flight checks`, a note that it is pulling images (this takes a minute), and no `[ERROR ...]` lines. `[WARNING ...]` lines are advice, not failures: a warning that the sandbox (pause) image containerd uses differs from the one kubeadm recommends is common and harmless here. Any `[ERROR ...]` line names exactly which checklist item failed, for example `[ERROR Swap]` or `[ERROR FileContent--proc-sys-net-ipv4-ip_forward]`.

5. **Break it on purpose, on `worker2` only, and then forget about it.** Simulate the most common real-world slip: the runtime isn't running after a reboot.
   ```bash
   ssh lab@worker2 'sudo systemctl disable --now containerd'
   ```
   Write "worker2: containerd disabled on purpose" on a sticky note. Don't check anything now. On day 4, `worker2` will fail to join, and you will diagnose it from the error message as if you didn't know.

6. **Commit:**
   ```bash
   git add infra && git commit -m "feat: node prep script for containerd and kubeadm"
   ```

:::details Reference checks for a prepared node
```bash
lsmod | grep -E 'overlay|br_netfilter'                           # both listed
sysctl net.ipv4.ip_forward net.bridge.bridge-nf-call-iptables    # both = 1
swapon --show                                                    # no output = no swap
grep SystemdCgroup /etc/containerd/config.toml                   # true
sudo crictl info >/dev/null && echo "runtime answers"
sudo firewall-cmd --list-ports                                   # 10250/tcp ... plus 6443/tcp on control planes
rpm -q kubelet kubeadm kubectl                                   # all the same minor
sudo kubeadm init phase preflight                                # on cp1: no [ERROR] lines
```
:::

### Check yourself

:::details Why is the kubelet in a restart loop right now, and why is that fine?
It has no configuration file and no certificates yet, so it exits straight away and systemd restarts it. `kubeadm init` (on the control plane) or `kubeadm join` (on workers) writes that configuration, and then it stays up.
:::

:::details What would `dnf update` do to the kubelet without the `exclude=` line?
It could upgrade the kubelet to a newer patch, or even a newer minor if you change the repo, at a random moment and outside the upgrade order kubeadm expects. The exclude makes upgrades something you do on purpose with `--disableexcludes=kubernetes`.
:::

:::details Which ports does a control plane node need that a worker doesn't?
6443 (API server), 2379-2380 (etcd client and peer), 10257 (controller manager) and 10259 (scheduler).
:::

:::details Why rewrite the containerd config from Docker's package?
Docker's package ships a config with the CRI plugin turned off, because Docker doesn't use CRI. The kubelet only speaks CRI, so with that file it gets no answer from the runtime.
:::

Extra reading (optional): the Kubernetes pages "Installing kubeadm" and "Container runtimes" are the official versions of today's checklist.

Docs: kinst cri ports

## Day 3: kubeadm init and a CNI plugin
Goal: A working single control plane with Calico networking, reachable from the Rocky host with a named context.

:::note
**Outside reading needed today: one lookup on the Calico website (about 5 minutes).** In step 4 you need the current Calico version number and its install file names. Open the Calico docs at `docs.tigera.io`, go to Calico Open Source, then the quickstart for installing on Kubernetes with the operator. Note two things: the version (it looks like `v3.31.2`) and whether its first command creates a file called `operator-crds.yaml` before `tigera-operator.yaml` (newer releases do). Everything else is on this page.
:::

### Learn (30 min)

#### The problem: someone has to start the brain
A cluster's control plane is four programs: the **API server** (the front desk everyone talks to), **etcd** (the database that remembers everything), the **scheduler** (decides which node each pod goes on) and the **controller manager** (runs the controller loops from week 1). They need certificates to trust each other, config files to find each other, and something to start them. `kubeadm init` does all of that on `cp1` in about two minutes.

#### The analogy: opening a new office
`kubeadm init` is like opening an office building in a fixed order: check the building is safe (preflight), print ID badges for every staff member (certificates), write each person's contact sheet (kubeconfig files), install the filing room (etcd), seat the managers (API server, scheduler, controller manager), wait until the front desk answers the phone, pin the office rules on the noticeboard (config uploaded into the cluster), mark the manager's office "staff only" (taint), print one-day visitor passes (bootstrap token), and finally hire the receptionist and the post room (CoreDNS and kube-proxy).

Where it breaks down: an office opening is done once. kubeadm can redo any single step, because each one is a separate **phase** you can run alone with `kubeadm init phase <name>`.

#### The phases you will see in the log

| Log prefix | What it does |
|---|---|
| `[preflight]` | The checks from yesterday, plus pulling the control plane images |
| `[certs]` | Creates a cluster CA (certificate authority) and signs certificates for every component, in `/etc/kubernetes/pki` |
| `[kubeconfig]` | Writes `admin.conf`, `super-admin.conf`, `kubelet.conf`, `controller-manager.conf`, `scheduler.conf` |
| `[etcd]` and `[control-plane]` | Writes **static pod** manifests into `/etc/kubernetes/manifests` |
| `[kubelet-start]` | Writes the kubelet's config and starts it; the kubelet then runs those manifests |
| `[wait-control-plane]`, `[api-check]` (names vary a little by version) | Waits until the kubelet and the API server are healthy |
| `[upload-config]`, `[upload-certs]` | Saves the cluster settings (and, with `--upload-certs`, an encrypted copy of the CA keys) inside the cluster |
| `[mark-control-plane]` | Adds a label and the `NoSchedule` taint to `cp1` |
| `[bootstrap-token]` | Creates the token that workers use to join |
| `[addons]` | Installs CoreDNS and kube-proxy |

#### Static pods: how the brain starts before there is a brain
There is a chicken-and-egg problem: normally you create pods by asking the API server, but the API server is itself a pod. The answer is **static pods**. The kubelet watches a folder (`/etc/kubernetes/manifests`) and runs any pod manifest it finds there, with no API server involved. Drop a file in, the pod starts; take it out, the pod stops. kubeadm writes four files there. You'll use this on day 5 and a lot in week 9.

#### `controlPlaneEndpoint`: a name that can move
Every certificate and kubeconfig has to name the API server somehow. If they all said "192.168.122.11", you could never put a load balancer in front later without reissuing everything. So you give a stable name, `cp.lab:6443`, that points at `cp1` today and at `lb1` in week 9. kubeadm puts that name into the API server's certificate and into every kubeconfig. Setting it on a single control plane is the step that makes high availability possible later; kubeadm can't add it afterwards without a lot of work.

#### Why nodes stay `NotReady`: the CNI plugin
Kubernetes doesn't ship pod networking. It defines an interface, **CNI** (Container Network Interface), and expects you to install a plugin that gives each pod an IP and connects pods across nodes. Until one is installed, the kubelet reports "network plugin not ready", the node is `NotReady`, and CoreDNS pods stay `Pending`. This is expected, not a fault.

This course uses **Calico**. It gives pods addresses from 10.244.0.0/16, carries traffic between nodes, and enforces NetworkPolicy (needed later). It is installed by an **operator**: a controller you install first, which then installs and manages Calico for you based on one custom resource that says "here is my pod CIDR".

**Calico's default pod CIDR is 192.168.0.0/16, which overlaps the libvirt network.** You must change it to 10.244.0.0/16, matching `podSubnet` below, or pod traffic collides with your VMs' own addresses.

#### The config file, annotated

```yaml infra/kubeadm/cluster.yaml, annotated
apiVersion: kubeadm.k8s.io/v1beta4   # kubeadm's config format version (check: kubeadm config print init-defaults | head)
kind: ClusterConfiguration           # settings shared by the whole cluster
kubernetesVersion: __VERSION__       # filled in from the installed kubeadm, e.g. v1.36.2
controlPlaneEndpoint: cp.lab:6443    # the stable name; goes into certificates and kubeconfigs
networking:
  podSubnet: 10.244.0.0/16           # pod IPs; must match Calico's cidr
  serviceSubnet: 10.96.0.0/12        # Service IPs (the default, written out so you can see it)
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Control plane | API server, etcd, scheduler and controller manager: the cluster's brain |
| Static pod | A pod the kubelet runs straight from a file on disk, without the API server |
| CA (certificate authority) | The key that signs every other certificate in the cluster, so they can trust each other |
| kubeconfig | A file with an API server address, a CA to trust, and a client certificate (who you are) |
| `controlPlaneEndpoint` | The stable name and port for the API server |
| CNI plugin | The add-on that gives pods IPs and connects them across nodes |
| Operator | A controller that installs and manages a piece of software for you |
| Bootstrap token | A short-lived password a new node uses to join |

### Do
1. **Write the config file** from the annotated version into `infra/kubeadm/cluster.yaml`, copy it to `cp1`, fill in the version and run init:
   ```bash
   scp infra/kubeadm/cluster.yaml lab@cp1:/tmp/
   ssh lab@cp1
   sed -i "s/__VERSION__/$(kubeadm version -o short)/" /tmp/cluster.yaml
   cat /tmp/cluster.yaml
   sudo kubeadm init --config /tmp/cluster.yaml --upload-certs | tee ~/kubeadm-init.log
   ```
   `cat` should show a real version such as `v1.36.2`. Init takes one to three minutes and ends with something like:
   ```text Expected output (the end), roughly
   Your Kubernetes control-plane has initialized successfully!

   To start using your cluster, you need to run the following as a regular user:

     mkdir -p $HOME/.kube
     sudo cp -i /etc/kubernetes/admin.conf $HOME/.kube/config
     sudo chown $(id -u):$(id -g) $HOME/.kube/config
   ...
   You can now join any number of control-plane nodes running the following command on each as root:

     kubeadm join cp.lab:6443 --token abcdef.0123456789abcdef \
           --discovery-token-ca-cert-hash sha256:1f2e... \
           --control-plane --certificate-key 9a8b...

   Then you can join any number of worker nodes by running the following on each as root:

   kubeadm join cp.lab:6443 --token abcdef.0123456789abcdef \
           --discovery-token-ca-cert-hash sha256:1f2e...
   ```
   You don't need to copy the join commands; day 4 makes fresh ones. If init fails, the last lines say which phase. The most common cause is the kubelet never becoming healthy. Read its log and look at the first error:
   ```bash
   sudo journalctl -u kubelet --no-pager | tail -30
   ```
   To retry cleanly, wipe the node, fix the cause, and run init again:
   ```bash
   sudo kubeadm reset -f && sudo rm -rf /etc/cni/net.d ~/.kube
   ```

2. **Give yourself kubectl on `cp1` and look:**
   ```bash
   mkdir -p ~/.kube && sudo cp /etc/kubernetes/admin.conf ~/.kube/config && sudo chown $(id -u):$(id -g) ~/.kube/config
   kubectl get nodes
   kubectl get pods -A
   ```
   You should see:
   ```text Expected output, roughly
   NAME   STATUS     ROLES           AGE   VERSION
   cp1    NotReady   control-plane   90s   v1.36.2

   NAMESPACE     NAME                          READY   STATUS    RESTARTS   AGE
   kube-system   coredns-xxxxxxxxx-abcde       0/1     Pending   0          80s
   kube-system   coredns-xxxxxxxxx-fghij       0/1     Pending   0          80s
   kube-system   etcd-cp1                      1/1     Running   0          90s
   kube-system   kube-apiserver-cp1            1/1     Running   0          90s
   kube-system   kube-controller-manager-cp1   1/1     Running   0          90s
   kube-system   kube-proxy-klmno              1/1     Running   0          80s
   kube-system   kube-scheduler-cp1            1/1     Running   0          90s
   ```
   How to read it: the four control plane pods end in `-cp1`. That suffix marks a static pod: the name is the manifest's name plus the node it runs on. `NotReady` and `Pending` CoreDNS are exactly the "no CNI yet" symptom from Learn. Confirm it; the output should mention that the network plugin is not ready:
   ```bash
   kubectl describe node cp1 | grep -i network
   ```

3. **Read the log you saved.** Open it (quit with `q`) and match each `[prefix]` to the phase table above. Then see that every phase is its own command:
   ```bash
   less ~/kubeadm-init.log
   sudo kubeadm init phase --help
   ```
   The second command lists the phases.

4. **Install Calico with its operator.** Use the version you looked up. If the quickstart has an `operator-crds.yaml` step, keep that line; if not, delete it.
   ```bash
   CALICO=v3.31.2     # replace with the release you looked up
   kubectl create -f https://raw.githubusercontent.com/projectcalico/calico/$CALICO/manifests/operator-crds.yaml
   kubectl create -f https://raw.githubusercontent.com/projectcalico/calico/$CALICO/manifests/tigera-operator.yaml
   curl -sLO https://raw.githubusercontent.com/projectcalico/calico/$CALICO/manifests/custom-resources.yaml
   sed -i 's#192.168.0.0/16#10.244.0.0/16#' custom-resources.yaml
   grep -n cidr custom-resources.yaml
   kubectl create -f custom-resources.yaml
   ```
   `grep` must show `cidr: 10.244.0.0/16`. If it still shows 192.168, stop and fix the file before the last command: changing the pool afterwards is painful. `kubectl create` prints a list of `... created` lines. Now watch it come up (leave `watch` with `Ctrl+C`):
   ```bash
   watch kubectl get pods -A
   kubectl get tigerastatus
   kubectl get nodes
   ```
   Over two to four minutes you should see pods in `tigera-operator` and `calico-system` appear and reach `Running`, then CoreDNS leave `Pending`. `kubectl get tigerastatus` shows each Calico component with `AVAILABLE True` when done, and `cp1` turns `Ready`. If Calico pods sit in `ImagePullBackOff`, the version string is wrong; check with:
   ```bash
   kubectl describe pod -n calico-system <pod>
   ```
   If CoreDNS stays Pending after Calico is up, describe it and read the Events.

5. **Use the cluster from the Rocky host** with a clear context name. Leave `cp1` with `exit` first. You copy the admin kubeconfig down and merge it into your existing one, which holds `lab-k3s`:
   ```bash
   # on the Rocky host
   scp lab@cp1:.kube/config ~/.kube/lab-kubeadm.conf
   cp ~/.kube/config ~/.kube/config.bak
   KUBECONFIG=~/.kube/config:~/.kube/lab-kubeadm.conf kubectl config view --flatten > /tmp/merged
   mv /tmp/merged ~/.kube/config && chmod 600 ~/.kube/config
   kubectl config rename-context kubernetes-admin@kubernetes lab-kubeadm
   kubectl config get-contexts
   kubectl --context lab-kubeadm get nodes
   ```
   How it works: `KUBECONFIG` with two files separated by `:` makes kubectl see both as one, and `view --flatten` writes that combined view out as a single file with the certificates embedded. `get-contexts` should list both `lab-k3s` and `lab-kubeadm`, and the last command shows `cp1 Ready`. The host reaches `cp.lab` because you put it in the host's `/etc/hosts` on day 1. If something goes wrong, put your old file back:
   ```bash
   cp ~/.kube/config.bak ~/.kube/config
   ```

6. **Save the Calico change in the repo** and make sure no secret is staged:
   ```bash
   cd ~/k8s-lab
   scp lab@cp1:custom-resources.yaml infra/kubeadm/calico-custom-resources.yaml
   CALICO=v3.31.2     # the same version you used on cp1 (that variable stayed on cp1)
   echo "CALICO=$CALICO" > infra/kubeadm/calico-version
   git add infra && git status
   ```
   `git status` must list only files under `infra/`. If it ever lists a kubeconfig or `admin.conf`, unstage it:
   ```bash
   git restore --staged <file>
   ```

7. **Commit:**
   ```bash
   git commit -m "feat: kubeadm init config and calico for lab-kubeadm"
   ```

:::details Reference: the join command two ways, and recovering from a failed init
```bash
# 1. the easy way: a fresh token and the full command
sudo kubeadm token create --print-join-command
# 2. by hand: list tokens, then compute the CA hash yourself
sudo kubeadm token list
openssl x509 -pubkey -in /etc/kubernetes/pki/ca.crt | openssl rsa -pubin -outform der 2>/dev/null \
  | openssl dgst -sha256 -hex | sed 's/^.* //'      # put "sha256:" in front of this value

# init failed halfway: read, wipe, fix, retry
sudo journalctl -u kubelet --no-pager | tail -20
sudo kubeadm reset -f && sudo rm -rf /etc/cni/net.d ~/.kube
```
Nodes stay `NotReady` until the Calico pods are Running. These two commands show progress and CoreDNS leaving Pending:
```bash
kubectl get pods -n calico-system
kubectl -n kube-system get pods -l k8s-app=kube-dns
```
:::

### Check yourself

:::details Why are nodes `NotReady` before the CNI plugin is installed?
Kubernetes doesn't include pod networking. Until a CNI plugin is installed, the kubelet can't set up networking for pods and reports the node as not ready, and CoreDNS can't be scheduled.
:::

:::details What does `controlPlaneEndpoint` change, and why set it on a one-node control plane?
It puts a stable name (`cp.lab:6443`) into the API server certificate and every kubeconfig, instead of `cp1`'s address. That lets you move the name to a load balancer and add control planes later without reissuing certificates. kubeadm can't easily add it after init.
:::

:::details What are the two ways to get a join command after `kubeadm init` has scrolled away?
Run this on the control plane:
```bash
sudo kubeadm token create --print-join-command
```
Or list the tokens with `kubeadm token list` and compute the CA hash from `ca.crt` with `openssl`. (Or read the log you saved with `tee`, if the token is less than 24 hours old.)
:::

:::details How do the control plane pods start if the API server isn't running yet?
They are static pods: the kubelet reads their manifests from `/etc/kubernetes/manifests` and runs them directly, without asking the API server.
:::

Extra reading (optional): the Kubernetes page "Creating a cluster with kubeadm" walks through the same steps, and "kubeadm init" lists every flag and phase.

Docs: kinit kinitref cni calico

## Day 4: Join the workers and use the cluster
Goal: Two workers joined and Ready, workloads spread across them, and one broken node diagnosed from its symptoms.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### The problem: how does a stranger get into the club?
A new worker is a stranger to the cluster. It has no certificate, so the API server won't talk to it. And the worker can't be sure the API server it reached is really *your* cluster and not an impostor on the network. Joining solves both sides of that at once.

#### The analogy: a guest list and a photo of the bouncer
Imagine arriving at a private club.
- The **bootstrap token** is the one-day guest pass: "the bearer may come in and ask for a membership card." It proves *you* are allowed. It looks like `abcdef.0123456789abcdef` and expires after 24 hours by default.
- The **CA certificate hash** is a photo of the real bouncer that a friend gave you. When you arrive, you check the bouncer against the photo before handing over anything. It proves *they* are the right club. Technically it is a SHA-256 fingerprint of the cluster CA's public key.
- The **API endpoint** (`cp.lab:6443`) is the club's address.

`kubeadm join cp.lab:6443 --token ... --discovery-token-ca-cert-hash sha256:...` carries all three.

#### What happens during a join, step by step
1. **Preflight**: the same kind of checks as yesterday, run on the worker. If the runtime is missing or a port is busy, join stops here and changes nothing.
2. **Discovery**: the worker downloads the cluster's public info from the API server and checks the CA against the hash. Wrong hash: it refuses to continue.
3. **TLS bootstrap**: the kubelet uses the token to send a **CSR** (certificate signing request) saying "please give me a client certificate for node worker1". The cluster approves bootstrap CSRs automatically and signs it.
4. From now on the kubelet uses its own certificate (written to `/var/lib/kubelet/pki/` and referenced from `/etc/kubernetes/kubelet.conf`). The token is no longer needed.
5. The kubelet registers the Node object. Calico's agent and kube-proxy start on the new node (they are DaemonSets: one pod per node), and the node turns `Ready`.

```text A join, in one picture
worker1 ──token──────────────────> API server: "may I join?"
worker1 <──cluster CA──────────── API server
worker1: does the CA match my hash? yes
worker1 ──CSR (using the token)──> API server ── auto-approved, signed
worker1: now has its own certificate; registers as a Node
```

#### Why your pods avoid `cp1`
`kubeadm init` put a **taint** on `cp1`: `node-role.kubernetes.io/control-plane:NoSchedule`. A taint is a "keep out" sign; only pods with a matching **toleration** may be scheduled there. The control plane's own pods and the Calico and kube-proxy DaemonSets tolerate it. Your Deployments don't, so they land only on the workers. That keeps the brain free of noisy neighbours.

#### When a node won't join, or joins but stays `NotReady`
Look in two places, in this order:
1. The **error printed by `kubeadm join`** itself, or `kubectl describe node <name>`: the `Conditions` section has a `Ready` row with a human-readable message.
2. **The kubelet's log on that node**. The kubelet says exactly what it is waiting for. You read it with the command in the block below.

```bash
sudo journalctl -u kubelet -n 50 --no-pager
```

Common causes: the container runtime isn't running, the CNI pods can't start on that node (often a firewall port), or the clock is badly wrong (certificates look "not yet valid").

#### Words you just met

| Word | Plain meaning |
|---|---|
| Bootstrap token | A short-lived password that lets a new node ask for a certificate |
| CA cert hash | A fingerprint the new node uses to check it is talking to the right cluster |
| CSR | Certificate signing request: "please sign a certificate for me" |
| TLS bootstrap | The process of a kubelet trading its token for its own certificate |
| Taint / toleration | A "keep out" sign on a node / a pod's permission to ignore it |
| DaemonSet | Runs one copy of a pod on every (matching) node |

### Do
1. **Make a fresh join command on `cp1` and run it on both workers**, from the host:
   ```bash
   JOIN=$(ssh lab@cp1 'sudo kubeadm token create --print-join-command')
   echo "$JOIN"
   for h in worker1 worker2; do echo "=== $h"; ssh lab@$h "sudo $JOIN"; done
   ```
   `echo` shows the full command: endpoint, `--token`, `--discovery-token-ca-cert-hash`. For `worker1` you should see output ending in:
   ```text Expected output for worker1, roughly
   This node has joined the cluster:
   * Certificate signing request was sent to apiserver and a response was received.
   * The Kubelet was informed of the new secure connection details.

   Run 'kubectl get nodes' on the control-plane to see this node join the cluster.
   ```
   For `worker2` you should see it fail. That's the fault you planted on day 2. Pretend you don't know that yet.

2. **Diagnose `worker2` from its symptoms.** Read the error from step 1 first. It should be something like:
   ```text Expected error for worker2, roughly
   [preflight] Running pre-flight checks
   error execution phase preflight: [preflight] Some fatal errors occurred:
       [ERROR CRI]: container runtime is not running: ... dial unix /var/run/containerd/containerd.sock: connect: no such file or directory
   ```
   How to read it: `[ERROR CRI]` names the failing check (the container runtime interface). The socket file `containerd.sock` doesn't exist, which means nothing is listening, which means containerd isn't running. Confirm on the node and fix it:
   ```bash
   ssh lab@worker2 'systemctl is-active containerd; systemctl is-enabled containerd'
   ssh lab@worker2 'sudo systemctl enable --now containerd && sudo crictl info >/dev/null && echo runtime answers'
   ssh lab@worker2 "sudo $JOIN"
   ```
   The first command prints `inactive` and `disabled`. After the fix, the join succeeds. Because the first attempt failed in preflight, it changed nothing on the node, so no `kubeadm reset` was needed. (A join that fails *after* preflight does need `sudo kubeadm reset -f` before you retry.) Write the symptom you saw, in your own words, in `notes/mistakes.md`.

3. **Watch the nodes turn Ready** from the host:
   ```bash
   kubectl config use-context lab-kubeadm
   kubectl get nodes -o wide -w
   ```
   Within a minute or two, all three should show `Ready` (stop the watch with `Ctrl+C`):
   ```text Expected output, roughly
   NAME      STATUS   ROLES           AGE   VERSION   INTERNAL-IP      ...
   cp1       Ready    control-plane   1h    v1.36.2   192.168.122.11
   worker1   Ready    <none>          3m    v1.36.2   192.168.122.21
   worker2   Ready    <none>          1m    v1.36.2   192.168.122.22
   ```
   If a worker is stuck on `NotReady` for more than three minutes, run these, then read that node's kubelet log as Learn describes:
   ```bash
   kubectl describe node worker1 | sed -n '/Conditions/,/Addresses/p'
   kubectl get pods -n calico-system -o wide
   ```

4. **Label the workers and spread a Deployment:**
   ```bash
   kubectl label node worker1 worker2 node-role.kubernetes.io/worker=
   kubectl create deploy spread --image=nginx:stable --replicas=6
   kubectl get pods -o wide
   ```
   The label only changes the `ROLES` column to `worker`; it's cosmetic. The pods should be split between `worker1` and `worker2`, and none on `cp1`. Confirm why:
   ```bash
   kubectl describe node cp1 | grep Taints
   ```
   It shows `node-role.kubernetes.io/control-plane:NoSchedule`.

5. **Revisit week 4's scheduling rules on real nodes.** First, a Deployment that demands "never two of us on the same node":
   ```yaml phase-03-cluster-admin/week-08/anti.yaml
   apiVersion: apps/v1
   kind: Deployment
   metadata:
     name: anti
   spec:
     replicas: 3
     selector:
       matchLabels: {app: anti}
     template:
       metadata:
         labels: {app: anti}
       spec:
         affinity:
           podAntiAffinity:
             requiredDuringSchedulingIgnoredDuringExecution:   # a hard rule, not a preference
               - labelSelector:
                   matchLabels: {app: anti}                   # "pods like me"
                 topologyKey: kubernetes.io/hostname          # "...must not share a node"
         containers:
           - name: nginx
             image: nginx:stable
   ```
   Save it as `phase-03-cluster-admin/week-08/anti.yaml` in `~/k8s-lab` (the `mkdir` below creates the folder if you haven't yet), apply it and look:
   ```bash
   mkdir -p phase-03-cluster-admin/week-08
   kubectl apply -f phase-03-cluster-admin/week-08/anti.yaml
   kubectl get pods -l app=anti -o wide
   kubectl describe pod -l app=anti | grep -A5 Events | tail -5
   ```
   You should see two pods `Running` (one per worker) and one `Pending`. Its event says something like `0/3 nodes are available: 1 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }, 2 node(s) didn't match pod anti-affinity rules`. Read that sentence carefully: it accounts for all three nodes. This is what "required" means: the scheduler would rather leave a pod Pending than break the rule.

   Then add a `topologySpreadConstraints` block to `spread` with `maxSkew: 1` on `kubernetes.io/hostname`, as in the reference below. Open the Deployment in your editor (or export it to a file first), add the block, and save:
   ```bash
   kubectl edit deploy spread
   ```
   Check the count of pods per node; it should be 3 and 3:
   ```bash
   kubectl get pods -l app=spread -o wide --no-headers | awk '{print $7}' | sort | uniq -c
   ```
   Delete `anti` afterwards:
   ```bash
   kubectl delete -f phase-03-cluster-admin/week-08/anti.yaml
   ```

6. **Check pod-to-pod networking across nodes, and DNS:**
   ```bash
   kubectl expose deploy spread --port=80
   kubectl run t --rm -it --image=busybox:stable --restart=Never -- sh -c 'nslookup spread; wget -qO- -T 3 spread | head -3'
   ```
   You should see `nslookup` return a `10.96.x.x` address for `spread.default.svc.cluster.local`, then the first lines of nginx's HTML (`<!DOCTYPE html>`...). That one command proves CoreDNS works, the Service works, and Calico carries traffic between nodes. The `--rm` removes the test pod when it exits. If `nslookup` times out, check that the CoreDNS pods are Running (`kubectl -n kube-system get pods -l k8s-app=kube-dns`); if DNS works but `wget` times out, suspect the firewall rules for Calico (port 4789/udp) on the workers.

7. **Write a join helper and commit.** Put step 1 in `infra/join-workers.sh` (the reference below has one), then:
   ```bash
   git add infra phase-03-cluster-admin && git commit -m "feat: join workers script"
   ```

:::details Reference: join-workers.sh and the spread constraint
```bash infra/join-workers.sh
#!/bin/bash
# usage: infra/join-workers.sh worker1 worker2 ...
set -euo pipefail
JOIN=$(ssh lab@cp1 'sudo kubeadm token create --print-join-command')
for h in "$@"; do echo "=== $h"; ssh lab@$h "sudo $JOIN"; done
```
```yaml
# add under spec.template.spec of Deployment spread
topologySpreadConstraints:
  - maxSkew: 1                           # node counts may differ by at most 1
    topologyKey: kubernetes.io/hostname  # count per node
    whenUnsatisfiable: DoNotSchedule     # a hard rule
    labelSelector:
      matchLabels: {app: spread}
```
:::

### Check yourself

:::details What three pieces of information does a join command carry?
The API endpoint (`cp.lab:6443`), a bootstrap token (proves the node may join) and the CA certificate hash (proves to the node that it reached the right cluster).
:::

:::details Why do your pods avoid `cp1`?
`cp1` has the taint `node-role.kubernetes.io/control-plane:NoSchedule`, and your pods have no toleration for it.
:::

:::details A node joined but is `NotReady`. Name two likely causes and where you'd look.
The CNI pods (Calico) can't run on it, or the kubelet can't reach its container runtime. Look at `kubectl describe node <name>` (the Ready condition's message) and `sudo journalctl -u kubelet` on the node; also `kubectl get pods -n calico-system -o wide`.
:::

:::details After the TLS bootstrap, does the node still use the token?
No. It uses its own client certificate. The token can expire without affecting nodes that have already joined.
:::

Extra reading (optional): the Kubernetes pages "kubeadm join" (the join workflow section) and "Taints and Tolerations".

Docs: kjoin kinit taint

## Day 5: Explore what you built
Goal: Know where every certificate, manifest and config file lives on a kubeadm node, and read each one.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### The problem: when the API server is down, `kubectl` can't help you
Everything you've done so far went through `kubectl`, which asks the API server. But in the exam and in real life the API server is sometimes the thing that's broken. Then the only way in is the node's own files and the container runtime. Today you learn the map, so you know where to look without searching.

The big idea: **everything kubeadm built is just files on disk**, and each file has one main reader.

#### The map

```text What lives where on cp1
/etc/kubernetes/
├── manifests/                  static pod files, read by the kubelet
│   ├── etcd.yaml
│   ├── kube-apiserver.yaml
│   ├── kube-controller-manager.yaml
│   └── kube-scheduler.yaml
├── pki/                        certificates and keys
│   ├── ca.crt, ca.key          the cluster CA (signs almost everything)
│   ├── apiserver.crt/.key      the API server's own "ID card"
│   ├── apiserver-kubelet-client.crt   API server's card when it calls kubelets
│   ├── front-proxy-ca.*, sa.key/sa.pub  (aggregation layer; service account token signing)
│   └── etcd/                   a separate CA just for etcd
├── admin.conf                  you: full admin, through RBAC
├── super-admin.conf            break-glass: bypasses RBAC entirely
├── controller-manager.conf     the controller manager's kubeconfig
├── scheduler.conf              the scheduler's kubeconfig
└── kubelet.conf                this node's kubelet kubeconfig
/var/lib/kubelet/
├── config.yaml                 the kubelet's settings (KubeletConfiguration)
├── kubeadm-flags.env           extra kubelet flags written by kubeadm
└── pki/                        the kubelet's own certificates
```

On a worker you find only the kubelet parts: `kubelet.conf`, `pki/ca.crt` and `/var/lib/kubelet/`. No manifests and no CA key.

#### Static pods: edit the file, the pod restarts
You met these on day 3. The rule that matters in practice: **to change a control plane flag, you edit its file in `/etc/kubernetes/manifests/` and save.** The kubelet notices within seconds, kills the old pod and starts a new one. There is nothing to `kubectl apply`. The objects you see in `kubectl get pods -n kube-system` named `kube-apiserver-cp1` are **mirror pods**: read-only reflections the kubelet posts so you can see them. Deleting a mirror pod with `kubectl` doesn't stop the real one.

Moving a file *out* of the folder stops that component. Moving it back starts it again. You'll use this trick a lot in week 9.

#### Certificates: ID cards with an expiry date
Every component proves who it is with a certificate signed by the cluster CA, like an ID card stamped by the passport office. Each card says:
- **Subject**: who this is (for example `CN=kube-apiserver`).
- **Issuer**: who stamped it (`CN=kubernetes`, the cluster CA).
- **Valid until**: kubeadm's component certificates last **one year**; the CA lasts **ten years**. Week 10 renews them.
- **Subject Alternative Names (SANs)**: for a server certificate, every name and IP it may be reached as. The API server's must include `cp.lab`, or clients connecting to that name will reject it.

#### Kubeconfig files: an address, a stamp to trust, and an ID card
Each `.conf` file is a kubeconfig with three parts: the API server address (`https://cp.lab:6443`), the CA certificate to trust, and a client certificate and key that say who you are. `admin.conf` belongs to the group `kubeadm:cluster-admins`, which RBAC grants full rights. `super-admin.conf` belongs to `system:masters`, a group that skips RBAC altogether, so even a broken RBAC setup can't lock it out. Keep that one on the node and use it only in emergencies.

#### Where the kubelet gets its settings
Three places, from most to least specific: `/var/lib/kubelet/config.yaml` (settings such as `cgroupDriver`, `clusterDNS` and `staticPodPath`), `/var/lib/kubelet/kubeadm-flags.env` (a few command-line flags) and, cluster-wide, the `kubelet-config` ConfigMap in `kube-system` that new nodes copy at join time. The cluster's kubeadm settings (your `cluster.yaml`, with defaults filled in) are kept in the `kubeadm-config` ConfigMap, which `kubeadm join` and `kubeadm upgrade` read.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Mirror pod | The read-only copy of a static pod that the kubelet shows in the API |
| Subject / Issuer | Who a certificate is for / who signed it |
| SAN | Subject Alternative Name: an extra name or IP a server certificate is valid for |
| `system:masters` | A group that bypasses all RBAC checks |
| KubeletConfiguration | The kubelet's settings file format |
| `crictl` | A command line for talking to the container runtime directly, bypassing Kubernetes |

### Do
1. **Walk the control plane files on `cp1`:**
   ```bash
   ssh lab@cp1
   sudo ls /etc/kubernetes /etc/kubernetes/manifests /etc/kubernetes/pki /etc/kubernetes/pki/etcd
   sudo grep -E -- '--(etcd-servers|service-cluster-ip-range|authorization-mode|client-ca-file)' /etc/kubernetes/manifests/kube-apiserver.yaml
   sudo grep -B1 -A3 'hostPath' /etc/kubernetes/manifests/etcd.yaml
   ```
   Compare the `ls` output with the map above. The `grep` on the API server should show something like:
   ```text Expected output, roughly
       - --authorization-mode=Node,RBAC
       - --client-ca-file=/etc/kubernetes/pki/ca.crt
       - --etcd-servers=https://127.0.0.1:2379
       - --service-cluster-ip-range=10.96.0.0/12
   ```
   Read each line: RBAC is on; client certificates are checked against the cluster CA; the API server finds etcd on this same machine; and Service IPs come from the range you set. The `etcd.yaml` grep shows two `hostPath` volumes: `/etc/kubernetes/pki/etcd` (certificates) and `/var/lib/etcd` (the data). Remember that second path for week 9.

2. **Inspect certificates:** who signed them, for which names, and when they expire.
   ```bash
   sudo kubeadm certs check-expiration
   sudo openssl x509 -in /etc/kubernetes/pki/apiserver.crt -noout -subject -issuer -enddate -ext subjectAltName
   ```
   `check-expiration` prints a table with one row per certificate and about `364d` in the `RESIDUAL TIME` column, then a second table for the CAs with about `9y`. The `openssl` command should print something like:
   ```text Expected output, roughly
   subject=CN=kube-apiserver
   issuer=CN=kubernetes
   notAfter=Dec 17 10:02:33 2027 GMT
   X509v3 Subject Alternative Name:
       DNS:cp.lab, DNS:cp1, DNS:kubernetes, DNS:kubernetes.default, DNS:kubernetes.default.svc, DNS:kubernetes.default.svc.cluster.local, IP Address:10.96.0.1, IP Address:192.168.122.11
   ```
   Find `cp.lab` in the SANs: that's `controlPlaneEndpoint` at work. `10.96.0.1` is the `kubernetes` Service's IP, which pods use to reach the API server.

3. **Read the kubelet's settings and how they point at the static pod folder:**
   ```bash
   sudo grep -E 'staticPodPath|cgroupDriver|clusterDNS|rotateCertificates' -A1 /var/lib/kubelet/config.yaml
   sudo cat /var/lib/kubelet/kubeadm-flags.env
   kubectl -n kube-system get cm kubeadm-config -o yaml | less
   ```
   You should see `staticPodPath: /etc/kubernetes/manifests` (the link between the kubelet and the folder), `cgroupDriver: systemd`, `clusterDNS` with `10.96.0.10` (CoreDNS's Service IP), and `rotateCertificates: true` (the kubelet renews its own certificate). In the ConfigMap, find your `podSubnet` and `controlPlaneEndpoint`. Quit `less` with `q`.

4. **See the control plane from the runtime's side**, the way you will when the API server is down:
   ```bash
   sudo crictl pods | head
   sudo crictl ps --name kube-apiserver
   sudo crictl logs $(sudo crictl ps --name kube-scheduler -q) 2>&1 | tail -5
   ```
   `crictl pods` lists pod sandboxes with names like `kube-apiserver-cp1`; `crictl ps` lists containers with their state (`Running`) and an ID. `crictl logs` shows the scheduler's last lines, usually leader election messages. None of this needs the API server, which is the point.

5. **Break it on purpose: take the scheduler away.** First predict: if there is no scheduler, what will a new pod look like, and what will its events say? Then:
   ```bash
   sudo mv /etc/kubernetes/manifests/kube-scheduler.yaml /root/
   sleep 20; sudo crictl ps --name kube-scheduler
   exit
   kubectl create deploy sched-test --image=nginx:stable
   kubectl get pods -l app=sched-test
   kubectl describe pod -l app=sched-test | tail -3
   ```
   `crictl ps` prints only the header: the kubelet stopped the scheduler because its file is gone. The new pod stays `Pending`, and `describe` ends with `Events: <none>`. **No events at all** is the clue: a `FailedScheduling` event means "the scheduler looked and found no node", while no event means "nobody looked". Now put it back:
   ```bash
   ssh lab@cp1 'sudo mv /root/kube-scheduler.yaml /etc/kubernetes/manifests/'
   kubectl get pods -l app=sched-test -w
   ```
   Within about 30 seconds the pod goes `ContainerCreating`, then `Running`. Stop the watch with `Ctrl+C` and clean up:
   ```bash
   kubectl delete deploy sched-test
   ```

6. **Write your own map and commit.** In `notes/week-08.md`, draw the file map from memory first, then correct it against the reference below, and add one line on what reads each file.
   ```bash
   git add notes && git commit -m "notes: kubeadm file map"
   ```

:::details Reference file map
```text
/etc/kubernetes/manifests/          static pod manifests            read by: kubelet
/etc/kubernetes/pki/                CA and component certs, keys    read by: control plane components
/etc/kubernetes/pki/etcd/           etcd CA and certs               read by: etcd and the API server
/etc/kubernetes/*.conf              kubeconfigs (admin, super-admin, scheduler, controller-manager, kubelet)
/var/lib/kubelet/config.yaml        KubeletConfiguration           read by: kubelet
/var/lib/kubelet/kubeadm-flags.env  extra kubelet flags            read by: kubelet service
kube-system/kubeadm-config          cluster-wide kubeadm settings   read by: kubeadm upgrade and join
kube-system/kubelet-config          cluster-wide kubelet settings   read by: kubeadm join and upgrade
```
:::

### Check yourself

:::details Which file would you edit to change an API server flag, and what restarts it?
`/etc/kubernetes/manifests/kube-apiserver.yaml`. The kubelet watches that folder and restarts the static pod when the file changes; you don't run any `kubectl` command.
:::

:::details Which kubeconfig bypasses RBAC, and why should it stay on the node?
`super-admin.conf`, because its identity is in the `system:masters` group, which skips authorization checks. Anyone holding it can do anything, even if RBAC is broken, so it's a break-glass key: keep it on the node and don't copy it around.
:::

:::details Pods are Pending with no events at all. Which component do you suspect?
The scheduler. If it were running and couldn't place the pod, it would post a `FailedScheduling` event. No events means nobody tried.
:::

:::details How long do kubeadm's certificates last?
Component certificates: one year. The CAs: ten years. `kubeadm certs check-expiration` shows both.
:::

Extra reading (optional): the Kubernetes pages "Certificate Management with kubeadm" and "Create static Pods".

Docs: pki certs static kubeletcfg

## Day 6 (weekend): Tear it down and rebuild against the clock
Goal: Destroy lab-kubeadm and rebuild it from `infra/` with no notes, timing each stage, then document the procedure. Allow about 3 hours.

:::note
**Outside reading needed today: none.** You use the Calico version you saved on day 3. Everything else is on this page.
:::

### Learn (15 min)

#### Why destroy something that works?
The phase 3 gate starts with "build a fresh cluster from the VMs", and so does real life after a disk dies. Today is the first rehearsal. The test is simple: **can the repo alone rebuild the cluster?** Anything you had to remember, look up or type by hand is a gap. Each gap you find today is one you won't find in the exam.

#### What makes a good build script
Think of a recipe card for someone who has never been in your kitchen.
- **Loud when something goes wrong.** `set -euo pipefail` at the top means: stop at the first failing command (`-e`), treat a missing variable as an error (`-u`), and notice failures in the middle of a pipe (`-o pipefail`). A script that carries on after an error builds a half-broken cluster and hides the cause.
- **Safe to run twice where it can be** (the word is **idempotent**). `mkdir -p` is idempotent; `kubeadm init` is not. Where a step can't be repeated, the script should stop with a clear message, like `create-vm.sh` does when the VM exists.
- **Settings at the top.** The Kubernetes minor and the Calico version are variables in one place, so next month's rebuild changes one line.
- **Waits for things instead of guessing.** `cloud-init status --wait` waits exactly as long as needed; `sleep 90` is a guess. Use the first wherever you can.

#### The stages you will time

```text The rebuild, stage by stage
1. VMs           create-vm.sh x3, wait for cloud-init
2. Node prep     hosts file + node-prep.sh on each node
3. Control plane kubeadm init on cp1, kubeconfig on cp1
4. Network       Calico operator + custom resources, wait for Ready
5. Workers       join-workers.sh
6. Access        copy and merge kubeconfig on the host, verify.sh
```

Node prep is usually the slowest stage (package downloads), and it is the one you can run on all three nodes at the same time.

### Do
1. **Destroy everything,** VMs and the old context:
   ```bash
   cd ~/k8s-lab
   for v in cp1:11 worker1:21 worker2:22; do infra/destroy-vm.sh ${v%%:*} ${v##*:}; done
   kubectl config delete-context lab-kubeadm
   kubectl config delete-user kubernetes-admin
   kubectl config delete-cluster kubernetes
   sudo virsh list --all
   ```
   `virsh list --all` should show none of the three. Deleting the old `kubernetes-admin` user and `kubernetes` cluster entries is what avoids a clash when you merge the new kubeconfig later. Leave the base image and the `default` network alone; they are not part of the cluster.

2. **Start a timer and rebuild from the repo only.** Follow days 1 to 4 using only the files in `infra/` (not this page). Write the clock time at the start and end of each of the six stages above. Each time you have to look something up or type something not in `infra/`, write it on a "gaps" list.

3. **Wrap the stages into one script,** `infra/build-lab-kubeadm.sh`, with the versions as variables at the top. Try to write it yourself from your stage list; the reference below is a working outline. Run it on a fresh set of VMs if you have time (destroy first).

4. **Write a check you can run every time,** `infra/verify.sh`:
   ```bash infra/verify.sh
   #!/bin/bash
   set -uo pipefail
   kubectl --context lab-kubeadm get nodes
   kubectl --context lab-kubeadm get pods -A --no-headers | grep -v -E 'Running|Completed' || echo "all pods healthy"
   kubectl --context lab-kubeadm run verify --rm -i --image=busybox:stable --restart=Never -- nslookup kubernetes.default
   ```
   You should see three `Ready` nodes, the line `all pods healthy`, and an `nslookup` answer with `10.96.0.1`. Any pod listed instead of "all pods healthy" is not Running: `kubectl describe` it.

5. **Add a "Rebuild lab-kubeadm" section to `README.md`:** what the host needs first (the baseline packages and base image), the one command, how long it took you, and how to verify. Test it by asking: could someone who has never seen this repo follow it?

6. **Write your stage times and gaps into `notes/week-08.md`,** then commit, push, open a pull request and merge it:
   ```bash
   git add . && git commit -m "feat: one-command lab-kubeadm build; notes: week 8" && git push -u origin phase-03/week-08-kubeadm
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```
   `git add .` adds everything not ignored, so run `git status` first and check no kubeconfig is in the list.

:::details Reference: build-lab-kubeadm.sh
```bash infra/build-lab-kubeadm.sh
#!/bin/bash
# Build lab-kubeadm from nothing: VMs, node prep, kubeadm init, Calico, workers.
set -euo pipefail
cd "$(dirname "$0")"
K8S_MINOR=${K8S_MINOR:-v1.36}
source kubeadm/calico-version          # sets CALICO, saved on day 3
NODES="cp1:2:4096:40:11:control worker1:4:16384:60:21:worker worker2:4:16384:60:22:worker"

echo "== 1. VMs"
for n in $NODES; do IFS=: read name cpu ram disk oct role <<<"$n"; ./create-vm.sh $name $cpu $ram $disk $oct; done
sleep 45                                # give sshd time to start

echo "== 2. node prep (in parallel)"
for n in $NODES; do
  IFS=: read name cpu ram disk oct role <<<"$n"
  ( until ssh -o StrictHostKeyChecking=accept-new -o ConnectTimeout=5 lab@$name true 2>/dev/null; do sleep 5; done
    ssh lab@$name 'cloud-init status --wait >/dev/null'
    scp -q hosts node-prep.sh lab@$name:/tmp/
    ssh lab@$name "cat /tmp/hosts | sudo tee -a /etc/hosts >/dev/null && sudo K8S_MINOR=$K8S_MINOR bash /tmp/node-prep.sh $role" ) &
done
wait                                    # note: a failure inside a background job won't stop the script

echo "== 3. control plane"
scp kubeadm/cluster.yaml lab@cp1:/tmp/
ssh lab@cp1 'sed -i "s/__VERSION__/$(kubeadm version -o short)/" /tmp/cluster.yaml &&
  sudo kubeadm init --config /tmp/cluster.yaml --upload-certs &&
  mkdir -p ~/.kube && sudo cp /etc/kubernetes/admin.conf ~/.kube/config && sudo chown $(id -u):$(id -g) ~/.kube/config'

echo "== 4. Calico $CALICO"
BASE=https://raw.githubusercontent.com/projectcalico/calico/$CALICO/manifests
ssh lab@cp1 "kubectl create -f $BASE/operator-crds.yaml || true; kubectl create -f $BASE/tigera-operator.yaml"
scp kubeadm/calico-custom-resources.yaml lab@cp1:/tmp/
ssh lab@cp1 'until kubectl apply -f /tmp/calico-custom-resources.yaml; do sleep 5; done
  kubectl wait --for=condition=Ready node/cp1 --timeout=600s'

echo "== 5. workers"
./join-workers.sh worker1 worker2

echo "== 6. access"
scp lab@cp1:.kube/config ~/.kube/lab-kubeadm.conf
echo "Now merge ~/.kube/lab-kubeadm.conf into ~/.kube/config, rename the context to lab-kubeadm, and run infra/verify.sh"
```
How to read the tricky parts: the `( ... ) &` runs each node's prep in the background so all three download packages at once, and `wait` pauses until all have finished. The `until ... do sleep 5; done` loops retry a step until it succeeds; the custom resources are retried (with `apply`, which is safe to repeat) because the operator's resource types take a few seconds to register. `|| true` after `operator-crds.yaml` lets the script carry on with Calico versions that don't have that file.
:::

### Check yourself

:::details Which stage took longest, and can any of it run in parallel?
For most people node prep is slowest, because of package downloads. The three nodes don't depend on each other, so their prep can run at the same time, as in the reference script. `kubeadm init` must finish before Calico and the joins.
:::

:::details What does `set -euo pipefail` do, and why does it matter here?
Stop on the first failing command, treat unset variables as errors, and catch failures inside pipes. Without it, a failed `kubeadm init` would be followed by Calico and joins against a cluster that doesn't exist, and the real error would scroll away.
:::

:::details What did you have to remember that isn't yet in the repo?
Your own answer, from your gaps list. Common ones: the kubeconfig merge commands, the Calico version, the `/etc/hosts` lines on the host, and the `virsh net-start default` after a host reboot. Each one belongs in a script or the README.
:::

:::details Could someone else rebuild lab-kubeadm from your README alone?
Only if it names the host prerequisites, the one command, the expected time and the verify step. If you had to explain anything out loud, add it.
:::

Docs: kinit kjoin kinst
