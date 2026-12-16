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
All work from now until week 15 happens on lab-kubeadm. The examples use Kubernetes v1.36 so that week 10 can upgrade to v1.37, which is the version the CKA environment runs at the time of writing (the Linux Foundation lists it on its CKA page and in its instructions for candidates). Before you start, check the current exam version and, if it has moved on, build one minor below it, so your upgrade lands on the exam's version.

### Lab plan
- Network: the libvirt `default` NAT network, 192.168.122.0/24. Fixed addresses: `lb1` .10 (week 9), `cp1` .11, `cp2` .12 and `cp3` .13 (week 9), `worker1` .21, `worker2` .22.
- Sizes: `cp1` 2 vCPU and 4 GB; each worker 4 vCPU and 16 GB.
- `cp.lab` is the API endpoint name. It points at `cp1` now and at the HAProxy VM from week 9, which is why `kubeadm init` uses it from day one.
- Pod network 10.244.0.0/16, Service network 10.96.0.0/12, so nothing overlaps the libvirt network or your LAN.

## Day 1: Create the VMs from scripts
Goal: Three Rocky Linux 10 VMs with fixed addresses and your SSH key, created by a script in `infra/` that you can run again any time.

### Learn (20 min)
- Cloud images are small, pre-installed disk images that configure themselves at first boot with cloud-init: hostname, users, SSH keys, packages. You give each VM its own copy-on-write overlay on top of one base image, so a new VM takes seconds.
- `virt-install --import --cloud-init user-data=FILE` creates a VM from an existing disk and attaches a cloud-init seed. `--cpu host-passthrough` gives the guest your real CPU model, which Rocky Linux 10 needs (it requires x86-64-v3) and which nested virtualisation needs later.
- A DHCP reservation in the libvirt network ties each VM's MAC address to a fixed IP, so the addresses in `/etc/hosts` stay true after every rebuild.
- Everything goes in `infra/` so the VMs are disposable. If you can't recreate a VM from the repo, you don't really have it.
- **How to learn this:**
  - **Anchor:** A VM is a disk overlay, a cloud-init seed and a DHCP reservation. If a VM isn't described in `infra/`, you can't reproduce it.
  - **Inspect or break:** Run `create-vm.sh` twice for one name and read the failure. Then run `destroy-vm.sh` and check `virsh list --all` and `virsh net-dumpxml default` for leftovers.
  - **Recall check:** Without notes, list in order what `create-vm.sh` does, from overlay disk to SSH login.
  - **Log it:** Log any libvirt, SELinux or cloud-init surprise in `notes/mistakes.md`.
  - **Next:** Day 2 turns these blank VMs into Kubernetes nodes.
- **Read more:** [libvirt network XML (DHCP host entries)](https://libvirt.org/formatnetwork.html); [cloud-init documentation](https://cloudinit.readthedocs.io/en/latest/)

### Do
1. Start the branch and install the virtualisation stack on the Rocky host (Rocky uses the modular libvirt daemons):
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-03/week-08-kubeadm
   sudo dnf install -y qemu-kvm libvirt virt-install guestfs-tools
   for d in qemu network storage nodedev secret interface nwfilter; do sudo systemctl enable --now virt${d}d.socket; done
   sudo virsh net-autostart default; sudo virsh net-start default 2>/dev/null; sudo virsh net-list
   sudo virt-host-validate qemu
   ```
2. Download the Rocky Linux 10 GenericCloud image as the base disk:
   ```bash
   sudo curl -L -o /var/lib/libvirt/images/rocky10-base.qcow2 \
     https://dl.rockylinux.org/pub/rocky/10/images/x86_64/Rocky-10-GenericCloud-Base.latest.x86_64.qcow2
   [ -f ~/.ssh/id_ed25519 ] || ssh-keygen -t ed25519 -N '' -f ~/.ssh/id_ed25519
   ```
3. Write the cloud-init template and the hosts file into the repo:
   ```yaml infra/cloud-init/user-data.tmpl
   #cloud-config
   hostname: __NAME__
   fqdn: __NAME__.lab
   users:
     - name: lab
       groups: wheel
       sudo: ALL=(ALL) NOPASSWD:ALL
       shell: /bin/bash
       ssh_authorized_keys:
         - __SSHKEY__
   package_update: true
   packages: [vim-enhanced, bash-completion, tar, jq, nfs-utils, iproute-tc]
   ```
   ```text infra/hosts
   192.168.122.10 lb1
   192.168.122.11 cp1 cp.lab
   192.168.122.12 cp2
   192.168.122.13 cp3
   192.168.122.21 worker1
   192.168.122.22 worker2
   ```
4. Write `infra/create-vm.sh`, which takes a name, vCPUs, memory in MiB, disk in GB and the last octet of the IP:
   ```bash infra/create-vm.sh
   #!/bin/bash
   # usage: infra/create-vm.sh NAME VCPUS RAM_MIB DISK_GB OCTET
   set -euo pipefail
   NAME=$1 CPUS=$2 RAM=$3 DISK=$4 OCT=$5
   DIR=/var/lib/libvirt/images
   MAC=52:54:00:6b:00:$(printf '%02x' "$OCT")
   cd "$(dirname "$0")"
   sudo qemu-img create -q -f qcow2 -F qcow2 -b $DIR/rocky10-base.qcow2 $DIR/$NAME.qcow2 "${DISK}G"
   sed -e "s/__NAME__/$NAME/" -e "s|__SSHKEY__|$(cat ~/.ssh/id_ed25519.pub)|" \
     cloud-init/user-data.tmpl > /tmp/$NAME-user-data
   sudo virsh net-update default add ip-dhcp-host \
     "<host mac='$MAC' name='$NAME' ip='192.168.122.$OCT'/>" --live --config 2>/dev/null || true
   sudo virt-install --name "$NAME" --vcpus "$CPUS" --memory "$RAM" --cpu host-passthrough \
     --disk "$DIR/$NAME.qcow2,bus=virtio" --import \
     --network "network=default,mac=$MAC,model=virtio" \
     --osinfo linux2022 --graphics none --noautoconsole \
     --cloud-init "user-data=/tmp/$NAME-user-data"
   ```
5. Create the three VMs and add the names to the host's `/etc/hosts`:
   ```bash
   chmod +x infra/create-vm.sh
   infra/create-vm.sh cp1 2 4096 40 11
   infra/create-vm.sh worker1 4 16384 60 21
   infra/create-vm.sh worker2 4 16384 60 22
   sudo virsh list
   grep -q cp.lab /etc/hosts || cat infra/hosts | sudo tee -a /etc/hosts
   sleep 60; for h in cp1 worker1 worker2; do ssh -o StrictHostKeyChecking=accept-new lab@$h hostname; done
   ```
6. Push the hosts file to every VM so they can find each other by name:
   ```bash
   for h in cp1 worker1 worker2; do
     scp infra/hosts lab@$h:/tmp/hosts && ssh lab@$h 'cat /tmp/hosts | sudo tee -a /etc/hosts >/dev/null'
   done
   ```
7. Write `infra/destroy-vm.sh` that runs `virsh destroy`, `virsh undefine --remove-all-storage` and removes the DHCP reservation for one VM. Test it on a throwaway VM (`infra/create-vm.sh scratch 1 1024 10 99`), so you trust it before you need it.
8. Commit: `git add infra && git commit -m "feat: VM scripts and cloud-init for lab-kubeadm"`.

:::details Stuck? Reference solution for destroy-vm.sh
```bash infra/destroy-vm.sh
#!/bin/bash
# usage: infra/destroy-vm.sh NAME OCTET
set -uo pipefail
NAME=$1 OCT=$2
MAC=52:54:00:6b:00:$(printf '%02x' "$OCT")
sudo virsh destroy "$NAME" 2>/dev/null
sudo virsh undefine "$NAME" --remove-all-storage
sudo virsh net-update default delete ip-dhcp-host \
  "<host mac='$MAC' name='$NAME' ip='192.168.122.$OCT'/>" --live --config
ssh-keygen -R "$NAME" >/dev/null 2>&1
```
:::

### Check yourself
- Why does each VM get a qcow2 overlay instead of a full copy of the image?
- What would break later if the VMs got random DHCP addresses?
- Why is `--cpu host-passthrough` needed for Rocky Linux 10 guests?

Docs: libvirtnet virtinstall cloudinit rockyimg

## Day 2: Prepare the nodes
Goal: Every node has containerd with the systemd cgroup driver, the kernel settings Kubernetes needs, firewalld rules for its role, and kubeadm, kubelet and kubectl pinned to one minor version.

### Learn (25 min)
- The kubelet doesn't run containers itself. It talks to a container runtime over CRI (Container Runtime Interface); here that's containerd. The runtime and the kubelet must agree on the cgroup driver, and on a systemd distro that's `systemd`.
- Kubernetes networking needs IP forwarding, and most CNI plugins need bridged traffic to pass through iptables, hence the `br_netfilter` module and two sysctls.
- The kubelet refuses to start with swap on unless you configure swap support, so turn swap off. Cloud images usually have none, but check.
- Packages come from `pkgs.k8s.io`, which has one repository per minor version. The repo file excludes the Kubernetes packages so a routine `dnf update` can't upgrade them by surprise; you install and upgrade them on purpose with `--disableexcludes=kubernetes`.
- SELinux stays enforcing in this course. The kubeadm docs suggest permissive mode; if a component fails with denials you can't resolve, `sudo ausearch -m avc -ts recent` shows them, and setting that one VM to permissive is an acceptable lab fallback, as long as you note it in `notes/mistakes.md`.
- **How to learn this:**
  - **Anchor:** Node prep is a checklist the kubelet enforces: swap off, two kernel modules, three sysctls, a runtime with the systemd cgroup driver, pinned packages and the right ports.
  - **Inspect or break:** Run `sudo kubeadm init phase preflight` on `cp1` and read every check. Then plant the `SystemdCgroup = false` fault on `worker2` as step 4 says.
  - **Recall check:** From memory, name the modules, the sysctls and the two ports that only control planes need.
  - **Log it:** Log which prerequisite you forgot first in `notes/mistakes.md`.
  - **Next:** Day 3 runs `kubeadm init` on a node that passes these checks.
- **Read more:** [Container runtimes: systemd cgroup driver](https://kubernetes.io/docs/setup/production-environment/container-runtimes/#systemd-cgroup-driver); [Installing kubeadm, kubelet and kubectl](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/install-kubeadm/#installing-kubeadm-kubelet-and-kubectl)
- **Tutorial (optional):** [Installing kubeadm](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/install-kubeadm/). Go to: Swap configuration, then Installing kubeadm, kubelet and kubectl. Why: the official prerequisite checklist, to check against your node-prep script. About 20 min.

### Do
1. Write the prep script. It takes the node's role so it opens the right ports:
   ```bash infra/node-prep.sh
   #!/bin/bash
   # usage: sudo K8S_MINOR=v1.36 bash node-prep.sh control|worker
   set -euo pipefail
   ROLE=$1; K8S_MINOR=${K8S_MINOR:-v1.36}
   swapoff -a; sed -i '/\sswap\s/ s/^/#/' /etc/fstab
   printf 'overlay\nbr_netfilter\n' > /etc/modules-load.d/k8s.conf
   modprobe overlay; modprobe br_netfilter
   cat > /etc/sysctl.d/k8s.conf <<EOF
   net.bridge.bridge-nf-call-iptables = 1
   net.bridge.bridge-nf-call-ip6tables = 1
   net.ipv4.ip_forward = 1
   EOF
   sysctl --system >/dev/null
   # containerd from the Docker CE repository
   dnf install -y dnf-plugins-core
   dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo
   dnf install -y containerd.io
   containerd config default > /etc/containerd/config.toml
   sed -i 's/SystemdCgroup = false/SystemdCgroup = true/' /etc/containerd/config.toml
   systemctl enable --now containerd
   systemctl restart containerd
   # Kubernetes packages, one minor version per repository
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
   # firewalld: trust the pod and service networks, open the ports for this role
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
2. Run it on each node:
   ```bash
   for h in cp1:control worker1:worker worker2:worker; do
     n=${h%%:*}; r=${h##*:}
     scp infra/node-prep.sh lab@$n:/tmp/ && ssh lab@$n "sudo K8S_MINOR=v1.36 bash /tmp/node-prep.sh $r"
   done
   ```
3. Check one node by hand, so you know what "prepared" looks like:
   ```bash
   ssh lab@cp1
   grep SystemdCgroup /etc/containerd/config.toml
   sudo crictl info | jq '.config.containerd.runtimes.runc.options // .config.containerd.runtimes' | head
   sysctl net.ipv4.ip_forward net.bridge.bridge-nf-call-iptables
   systemctl status kubelet --no-pager   # activating (auto-restart) is normal until kubeadm init
   getenforce; sudo firewall-cmd --list-all
   ```
4. Break it on purpose (on `worker2` only): set `SystemdCgroup = false`, restart containerd, and remember you did it. You'll find the symptom on day 4 when the node joins.
5. Commit: `git add infra && git commit -m "feat: node prep script for containerd and kubeadm"`.

:::details Stuck? Reference checks for a prepared node
```bash
lsmod | grep -E 'overlay|br_netfilter'                           # both listed
sysctl net.ipv4.ip_forward net.bridge.bridge-nf-call-iptables    # both = 1
swapon --show                                                    # no output
grep SystemdCgroup /etc/containerd/config.toml                   # true on cp1 and worker1
sudo crictl info >/dev/null && echo "runtime answers"
sudo firewall-cmd --list-ports                                   # 10250/tcp, 179/tcp, ... plus 6443/tcp on control planes
rpm -q kubelet kubeadm kubectl                                   # all one minor
sudo kubeadm init phase preflight                                # on cp1: every check passes
```
The kubelet restarting every few seconds is expected: it has no configuration until `kubeadm init` or `join` writes it.
:::

### Check yourself
- Why is the kubelet in a restart loop right now, and why is that fine?
- What would `dnf update` do to kubelet without the `exclude=` line?
- Which ports does a control plane node need that a worker doesn't?

Docs: kinst cri ports

## Day 3: kubeadm init and a CNI plugin
Goal: A working single control plane with Calico networking, reachable from the Rocky host with a named context.

### Learn (25 min)
- `kubeadm init` runs phases: preflight checks, certificates, kubeconfig files, static pod manifests for the control plane, waiting for the API server, uploading config, marking the control plane node, a bootstrap token, and the CoreDNS and kube-proxy add-ons. Each phase can be run alone with `kubeadm init phase`.
- `controlPlaneEndpoint` is a stable name for the API server. Setting it now (`cp.lab:6443`) puts that name in the certificates, which is what lets you add more control planes behind a load balancer in week 9.
- Until a CNI plugin is installed, nodes are `NotReady` and CoreDNS is Pending: there's no pod network. Calico provides pod networking and enforces NetworkPolicy, which you'll need for troubleshooting labs and Istio.
- The kubeconfig kubeadm writes (`/etc/kubernetes/admin.conf`) has full cluster-admin rights. Treat it like a root password and keep it out of git.
- **How to learn this:**
  - **Anchor:** `kubeadm init` is a fixed sequence of phases that ends with static pods and add-ons. It leaves nodes `NotReady` until a CNI plugin exists.
  - **Inspect or break:** Read the init log phase by phase, then run `sudo kubeadm init phase --help` to see each phase as its own command. Check `kubectl get nodes` before and after Calico.
  - **Recall check:** Without notes, say what `controlPlaneEndpoint` changes and the two ways to get a join command back.
  - **Log it:** Log any preflight error or CIDR clash in `notes/mistakes.md`.
  - **Next:** Day 4 joins the workers with the token this day created.
- **Read more:** [Creating a cluster with kubeadm: initialising the control plane](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/create-cluster-kubeadm/#initializing-your-control-plane-node); [kubeadm init reference](https://kubernetes.io/docs/reference/setup-tools/kubeadm/kubeadm-init/)
- **Tutorial (optional):** [Creating a cluster with kubeadm](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/create-cluster-kubeadm/). Go to: Initializing your control-plane node, then Installing a Pod network add-on. Why: the official init walk-through, which explains the options your script passes. About 25 min.

### Do
1. Write a kubeadm config file in the repo and run init on `cp1`:
   ```yaml infra/kubeadm/cluster.yaml
   apiVersion: kubeadm.k8s.io/v1beta4
   kind: ClusterConfiguration
   kubernetesVersion: __VERSION__
   controlPlaneEndpoint: cp.lab:6443
   networking:
     podSubnet: 10.244.0.0/16
     serviceSubnet: 10.96.0.0/12
   ```
   ```bash
   scp infra/kubeadm/cluster.yaml lab@cp1:/tmp/
   ssh lab@cp1
   sed -i "s/__VERSION__/$(kubeadm version -o short)/" /tmp/cluster.yaml
   sudo kubeadm init --config /tmp/cluster.yaml --upload-certs | tee ~/kubeadm-init.log
   mkdir -p ~/.kube && sudo cp /etc/kubernetes/admin.conf ~/.kube/config && sudo chown $(id -u):$(id -g) ~/.kube/config
   kubectl get nodes; kubectl get pods -A
   ```
2. Read `~/kubeadm-init.log` from top to bottom and match each `[phase]` line to the list above.
3. Install Calico with its operator. Look up the current Calico release first, and change its default pod CIDR to yours:
   ```bash
   CALICO=v3.0.0     # replace with the current Calico release
   kubectl create -f https://raw.githubusercontent.com/projectcalico/calico/$CALICO/manifests/tigera-operator.yaml
   curl -sLO https://raw.githubusercontent.com/projectcalico/calico/$CALICO/manifests/custom-resources.yaml
   sed -i 's#192.168.0.0/16#10.244.0.0/16#' custom-resources.yaml
   grep -n cidr custom-resources.yaml
   kubectl create -f custom-resources.yaml
   watch kubectl get pods -A        # wait for calico-system pods and CoreDNS to run
   kubectl get nodes                # cp1 becomes Ready
   ```
4. Copy the admin kubeconfig to the Rocky host and merge it into your kubeconfig with a clear context name:
   ```bash
   # on the Rocky host
   scp lab@cp1:.kube/config ~/.kube/lab-kubeadm.conf
   KUBECONFIG=~/.kube/config:~/.kube/lab-kubeadm.conf kubectl config view --flatten > /tmp/merged
   mv /tmp/merged ~/.kube/config && chmod 600 ~/.kube/config
   kubectl config rename-context kubernetes-admin@kubernetes lab-kubeadm
   kubectl config get-contexts
   kubectl --context lab-kubeadm get nodes
   ```
5. Save the init settings and Calico customisation in the repo (`infra/kubeadm/calico-custom-resources.yaml`), and check nothing secret is staged: `git status` must not list any kubeconfig.
6. Commit: `git add infra && git commit -m "feat: kubeadm init config and calico for lab-kubeadm"`.

:::details Stuck? Reference for the join command and init failures
```bash
# a join command, two ways
kubeadm token create --print-join-command
kubeadm token list     # then build it by hand:
openssl x509 -pubkey -in /etc/kubernetes/pki/ca.crt | openssl rsa -pubin -outform der 2>/dev/null \
  | openssl dgst -sha256 -hex | sed 's/^.* //'      # the value after "sha256:"

# init failed halfway: look, fix, wipe and retry
sudo journalctl -u kubelet --no-pager | tail -20
sudo kubeadm reset -f && sudo rm -rf /etc/cni/net.d ~/.kube
```
Nodes stay `NotReady` until the Calico pods are Running. `kubectl get pods -n calico-system` shows progress, and `kubectl -n kube-system get pods -l k8s-app=kube-dns` shows CoreDNS leaving Pending.
:::

### Check yourself
- Why are nodes `NotReady` before the CNI plugin is installed?
- What does `controlPlaneEndpoint` change, and why set it on a one-node control plane?
- What are the two ways to get a join command after `kubeadm init` has scrolled away?

Docs: kinit kinitref cni calico

## Day 4: Join the workers and use the cluster
Goal: Two workers joined and Ready, workloads spread across them, and one broken node diagnosed from its symptoms.

### Learn (20 min)
- Joining needs three things: the API endpoint, a bootstrap token (valid 24 hours by default), and the CA certificate hash so the new node can trust the API server it's talking to. `kubeadm token create --print-join-command` prints all three.
- On join, the kubelet uses the token to request a client certificate through the CSR API, which is approved automatically for bootstrapping nodes. After that the node talks to the API server with its own identity.
- A control plane node carries the taint `node-role.kubernetes.io/control-plane:NoSchedule`, so ordinary workloads only land on workers.
- A node that joins but stays `NotReady` usually has a CNI or kubelet problem. `kubectl describe node` shows the condition message, and `journalctl -u kubelet` on the node shows the details.
- **How to learn this:**
  - **Anchor:** A join is token plus CA hash: the node proves it may join, and verifies it is joining the right cluster. After that it has its own certificate.
  - **Inspect or break:** Diagnose `worker2` from `kubectl describe node` and `journalctl -u kubelet` before you open `config.toml`. Then watch a required anti-affinity leave one pod Pending.
  - **Recall check:** Recite the three pieces of a join command and the taint that keeps pods off the control plane.
  - **Log it:** Log the symptom you actually saw for the cgroup mismatch, not the cause you already knew.
  - **Next:** Day 5 opens the files these joins created on disk.
- **Read more:** [kubeadm join: join workflow](https://kubernetes.io/docs/reference/setup-tools/kubeadm/kubeadm-join/#join-workflow); [Taints and tolerations](https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/)
- **Tutorial (optional):** [Adding Linux worker nodes](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/adding-linux-nodes/). Go to: Adding Linux worker nodes, then Additional information for kubeadm join. Why: the official join steps and the notes on token and flag options. About 10 min.

### Do
1. Print a join command on `cp1` and run it on both workers:
   ```bash
   JOIN=$(ssh lab@cp1 'sudo kubeadm token create --print-join-command')
   for h in worker1 worker2; do ssh lab@$h "sudo $JOIN"; done
   kubectl config use-context lab-kubeadm
   kubectl get nodes -o wide -w
   ```
2. `worker2` has the cgroup driver mismatch you planted on day 2. Diagnose it from the symptoms before you look at the config:
   ```bash
   kubectl describe node worker2 | sed -n '/Conditions/,/Addresses/p'
   ssh lab@worker2 'sudo journalctl -u kubelet -n 40 --no-pager'
   ssh lab@worker2 'sudo crictl ps -a | head'
   ```
   Fix it (`SystemdCgroup = true`, restart containerd, restart kubelet) and write the symptom you actually saw in `notes/mistakes.md`.
3. Label the workers and deploy something across them:
   ```bash
   kubectl label node worker1 worker2 node-role.kubernetes.io/worker=
   kubectl create deploy spread --image=nginx:stable --replicas=6
   kubectl get pods -o wide
   ```
4. Revisit week 4 on real nodes: add a required pod anti-affinity on hostname to a 3-replica Deployment and see one pod stay Pending (two workers, one tainted control plane). Then add a `topologySpreadConstraints` entry with `maxSkew: 1` to `spread` and check the counts per node.
5. Check pod-to-pod networking across nodes and DNS:
   ```bash
   kubectl expose deploy spread --port=80
   kubectl run t --rm -it --image=busybox:stable --restart=Never -- sh -c 'nslookup spread; wget -qO- -T 3 spread | head -3'
   ```
6. Commit your scripts and a join helper (`infra/join-workers.sh` that wraps step 1): `git add infra && git commit -m "feat: join workers script"`.

:::details Stuck? Reference for the cgroup fix and the spread constraint
```bash
ssh lab@worker2 "sudo sed -i 's/SystemdCgroup = false/SystemdCgroup = true/' /etc/containerd/config.toml \
  && sudo systemctl restart containerd && sudo systemctl restart kubelet"
```
```yaml
# under spec.template.spec of Deployment spread
topologySpreadConstraints:
  - maxSkew: 1
    topologyKey: kubernetes.io/hostname
    whenUnsatisfiable: DoNotSchedule
    labelSelector:
      matchLabels: {app: spread}
```
For the anti-affinity, a required `podAntiAffinity` term with `topologyKey: kubernetes.io/hostname` and the Deployment's own label lets only two of three replicas schedule, because the control plane is tainted.
:::

### Check yourself
- What three pieces of information does a join command carry?
- Why do your pods avoid `cp1`?
- A node joined but is `NotReady`. Name two likely causes and where you'd look.

Docs: kjoin kinit taint

## Day 5: Explore what you built
Goal: Know where every certificate, manifest and config file lives on a kubeadm node, and read each one.

### Learn (20 min)
- `/etc/kubernetes/manifests/` holds static pod manifests for `kube-apiserver`, `kube-controller-manager`, `kube-scheduler` and `etcd`. The kubelet runs whatever is in that folder.
- `/etc/kubernetes/pki/` holds the cluster CA (`ca.crt`, `ca.key`), the API server's serving certificate, client certificates for talking to the kubelets and etcd, the front-proxy CA, and a separate etcd CA under `pki/etcd/`. Certificates last one year by default; the CA lasts ten.
- `/etc/kubernetes/*.conf` are kubeconfig files: `admin.conf` (you), `super-admin.conf` (a break-glass identity that bypasses RBAC), `controller-manager.conf`, `scheduler.conf` and `kubelet.conf`.
- The kubelet's settings are in `/var/lib/kubelet/config.yaml` (a KubeletConfiguration) plus flags in `/var/lib/kubelet/kubeadm-flags.env`. Cluster-wide kubeadm settings are stored in the `kubeadm-config` ConfigMap.
- **How to learn this:**
  - **Anchor:** Everything kubeadm builds is files: static pod manifests, PKI, kubeconfigs and kubelet config. Each file has one reader.
  - **Inspect or break:** Move `kube-scheduler.yaml` out and back, and compare the empty event list with a `FailedScheduling` event. Check the expiry of three certificates with `openssl`.
  - **Recall check:** Draw the file map on paper from memory: manifests, pki, `*.conf`, kubelet files, and what reads each.
  - **Log it:** Log which file you looked for in the wrong place in `notes/mistakes.md`.
  - **Next:** Day 6 rebuilds all of this from scripts, so every file you found must come from `infra/`.
- **Read more:** [Certificate management with kubeadm: check expiration](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-certs/#check-certificate-expiration); [Static pods](https://kubernetes.io/docs/tasks/configure-pod-container/static-pod/)

### Do
1. Walk the control plane files on `cp1`:
   ```bash
   ssh lab@cp1
   sudo ls -l /etc/kubernetes /etc/kubernetes/manifests /etc/kubernetes/pki /etc/kubernetes/pki/etcd
   sudo grep -E -- '--(etcd-servers|service-cluster-ip-range|authorization-mode|client-ca-file)' /etc/kubernetes/manifests/kube-apiserver.yaml
   sudo grep -A3 -E 'hostPath' /etc/kubernetes/manifests/etcd.yaml
   ```
2. Inspect certificates: who signed them, for which names, and when they expire:
   ```bash
   sudo kubeadm certs check-expiration
   sudo openssl x509 -in /etc/kubernetes/pki/apiserver.crt -noout -subject -issuer -enddate -ext subjectAltName
   sudo openssl x509 -in /etc/kubernetes/pki/apiserver-kubelet-client.crt -noout -subject
   ```
   Find `cp.lab` in the API server's subject alternative names.
3. Read the kubelet configuration and its link to the static pod folder:
   ```bash
   sudo grep -E 'staticPodPath|cgroupDriver|clusterDNS|rotateCertificates' /var/lib/kubelet/config.yaml
   sudo cat /var/lib/kubelet/kubeadm-flags.env
   kubectl -n kube-system get cm kubeadm-config -o yaml | less
   kubectl -n kube-system get cm kubelet-config -o yaml | head -30
   ```
4. Look at the control plane from the runtime's side, the way you will when the API server is down:
   ```bash
   sudo crictl pods
   sudo crictl ps --name kube-apiserver
   sudo crictl logs $(sudo crictl ps --name kube-scheduler -q) 2>&1 | tail -5
   ```
5. Break it on purpose: move `kube-scheduler.yaml` out of the manifests folder, create a new Deployment, and see its pods stay Pending with no events at all. Put the file back and watch them schedule. Note how "no events" differs from a `FailedScheduling` event.
6. Write `notes/week-08.md` with a sketch of where each file lives and what reads it. Commit: `git add notes && git commit -m "notes: kubeadm file map"`.

:::details Stuck? Reference file map and scheduler fix
```text
/etc/kubernetes/manifests/   static pod manifests          read by: kubelet
/etc/kubernetes/pki/         CA and component certs, keys   read by: control plane components
/etc/kubernetes/pki/etcd/    etcd CA and certs              read by: etcd and the API server
/etc/kubernetes/*.conf       kubeconfigs (admin, scheduler, controller-manager, kubelet)
/var/lib/kubelet/config.yaml KubeletConfiguration           read by: kubelet
/var/lib/kubelet/kubeadm-flags.env  extra kubelet flags      read by: kubelet service
kube-system/kubeadm-config   cluster-wide kubeadm settings  read by: kubeadm upgrade and join
```
```bash
# the scheduler break
ssh lab@cp1 'sudo mv /etc/kubernetes/manifests/kube-scheduler.yaml /root/'
kubectl create deploy sched-test --image=nginx:stable && kubectl describe pod -l app=sched-test | tail -5   # no events
ssh lab@cp1 'sudo mv /root/kube-scheduler.yaml /etc/kubernetes/manifests/'
```
:::

### Check yourself
- Which file would you edit to change an API server flag, and what restarts it?
- Which kubeconfig bypasses RBAC, and why should it stay on the node?
- Pods are Pending with no events at all. Which component do you suspect?

Docs: pki certs static kubeletcfg

## Day 6 (weekend): Tear it down and rebuild against the clock
Goal: Destroy lab-kubeadm and rebuild it from `infra/` with no notes, timing each stage, then document the procedure. Allow about 3 hours.

### Learn (10 min)
- The phase 3 gate starts with "build a fresh cluster from the VMs". Today is the first rehearsal. Anything you had to remember rather than read from the repo is a gap to fix in a script.
- A good build script is idempotent where it can be (safe to run twice) and loud where it can't (stops at the first error with `set -euo pipefail`).
- **How to learn this:**
  - **Anchor:** A cluster you can rebuild from the repo is the real deliverable. The scripts are the documentation.
  - **Inspect or break:** Time every stage, then list each thing you typed from memory instead of running from `infra/`. Each is a gap.
  - **Recall check:** Run the rebuild a second time from the README alone, and note every step the README doesn't say.
  - **Log it:** Log stage times and gaps in `notes/week-08.md` and your slowest stage in `notes/mistakes.md`.
  - **Next:** Week 9 adds etcd backups and a three-node control plane to this cluster.
- **Read more:** [Creating a cluster with kubeadm](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/create-cluster-kubeadm/); [Installing kubeadm](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/install-kubeadm/)

### Do
1. Destroy everything: `for v in cp1:11 worker1:21 worker2:22; do infra/destroy-vm.sh ${v%%:*} ${v##*:}; done`, and remove the `lab-kubeadm` context with `kubectl config delete-context lab-kubeadm`.
2. Start a timer and rebuild from the repo only: create the VMs, push hosts, prep the nodes, init, Calico, join, merge the kubeconfig. Record the time for each stage.
3. Wrap the stages into `infra/build-lab-kubeadm.sh` so the next rebuild is one command, stopping after each stage only if something fails. Keep the Calico version in one variable at the top.
4. Verify the result the same way every time and put the checks in `infra/verify.sh`:
   ```bash
   kubectl --context lab-kubeadm get nodes
   kubectl --context lab-kubeadm get pods -A | grep -v -E 'Running|Completed' || echo "all pods healthy"
   kubectl --context lab-kubeadm run t --rm -i --image=busybox:stable --restart=Never -- nslookup kubernetes.default
   ```
5. Add a "Rebuild lab-kubeadm" section to `README.md`: prerequisites on the host, the one command, how long it takes, and how to verify.
6. Write your stage times into `notes/week-08.md`, commit, push, open a pull request with what you learned, and merge it:
   ```bash
   git add . && git commit -m "feat: one-command lab-kubeadm build; notes: week 8" && git push -u origin phase-03/week-08-kubeadm
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Stuck? Reference solution for build-lab-kubeadm.sh
```bash infra/build-lab-kubeadm.sh
#!/bin/bash
# Build lab-kubeadm from nothing: VMs, node prep, kubeadm init, Calico, workers.
set -euo pipefail
cd "$(dirname "$0")"
K8S_MINOR=${K8S_MINOR:-v1.36}
CALICO=${CALICO:?set CALICO to the Calico release, for example v3.x.y}
NODES="cp1:2:4096:40:11:control worker1:4:16384:60:21:worker worker2:4:16384:60:22:worker"
for n in $NODES; do IFS=: read name cpu ram disk oct role <<<"$n"; ./create-vm.sh $name $cpu $ram $disk $oct; done
echo "waiting for cloud-init"; sleep 90
for n in $NODES; do
  IFS=: read name cpu ram disk oct role <<<"$n"
  ssh -o StrictHostKeyChecking=accept-new lab@$name 'cloud-init status --wait >/dev/null'
  scp hosts node-prep.sh lab@$name:/tmp/
  ssh lab@$name "cat /tmp/hosts | sudo tee -a /etc/hosts >/dev/null && sudo K8S_MINOR=$K8S_MINOR bash /tmp/node-prep.sh $role"
done
scp kubeadm/cluster.yaml lab@cp1:/tmp/
ssh lab@cp1 'sed -i "s/__VERSION__/$(kubeadm version -o short)/" /tmp/cluster.yaml &&
  sudo kubeadm init --config /tmp/cluster.yaml --upload-certs &&
  mkdir -p ~/.kube && sudo cp /etc/kubernetes/admin.conf ~/.kube/config && sudo chown $(id -u):$(id -g) ~/.kube/config'
ssh lab@cp1 "kubectl create -f https://raw.githubusercontent.com/projectcalico/calico/$CALICO/manifests/tigera-operator.yaml"
scp kubeadm/calico-custom-resources.yaml lab@cp1:/tmp/ && ssh lab@cp1 'kubectl create -f /tmp/calico-custom-resources.yaml'
JOIN=$(ssh lab@cp1 'sudo kubeadm token create --print-join-command')
for w in worker1 worker2; do ssh lab@$w "sudo $JOIN"; done
scp lab@cp1:.kube/config ~/.kube/lab-kubeadm.conf
echo "merge ~/.kube/lab-kubeadm.conf into ~/.kube/config and rename the context to lab-kubeadm"
```
:::

### Check yourself
- Which stage took longest, and can any of it run in parallel?
- What did you have to remember that isn't yet in the repo?
- Could someone else rebuild lab-kubeadm from your README alone?

Docs: kinit kjoin kinst
