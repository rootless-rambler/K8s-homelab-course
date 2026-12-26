---
title: Homelab baseline
lede: One page for the host, the three clusters, the address plan and the shared NFS export. Set this up once and the week pages can assume it.
---
Every week page uses the numbers on this page. If you change one (an address, a CIDR, a VM size), change it everywhere it appears, or keep to the values here and the labs work as written.

## The host and the three clusters
The host is one machine running Rocky Linux 10 with a CPU that has hardware virtualisation (Intel VT-x or AMD-V). Rocky Linux 10 needs an x86-64-v3 CPU, so a very old processor will not boot the guests. The weeks assume one user with `sudo`, `firewalld` on, SELinux enforcing and libvirt's modular daemons.

| Cluster | Where it runs | Role | Phases |
|---|---|---|---|
| `lab-k3s` | K3s directly on the host | Fast playground, git and GitOps practice, KubeVirt on the host's `/dev/kvm` | 1, 2, 6, 7, 8 |
| `lab-kubeadm` | KVM VMs on libvirt's `default` network | Exam-style kubeadm cluster: etcd, upgrades, HA, Istio, live migration | 3 to 5, 6 (live migration), 7 |
| `lab-iac` | KVM VMs on its own `lab-iac` network, built by Terraform and Terragrunt | Disposable K3s cluster you destroy and rebuild from code | 8 |

You will not run everything at once. `lab-kubeadm` is shut down in week 22 and comes back in week 26. `lab-iac` exists only during week 34 and can be destroyed afterwards.

## Sizing
These are the sizes the week pages use. Disk images are thin-provisioned qcow2 overlays, so the disk figure is a ceiling, not space used on day one.

| Machine | Count | vCPU | RAM | Disk | Used from |
|---|---|---|---|---|---|
| Host, K3s and KubeVirt | 1 | all | about 8 GB for K3s, KubeVirt guests and NFS | 100 GB free under `/var/lib/rancher` and `/srv/nfs` | Week 1 |
| `lb1` (HAProxy) | 1 | 1 | 1 GB | 10 GB | Week 9 |
| `cp1` | 1 | 2 | 4 GB | 40 GB | Week 8 |
| `cp2`, `cp3` | 2 | 2 each | 4 GB each | 40 GB each | Week 9 |
| `worker1`, `worker2` | 2 | 4 each | 16 GB each | 60 GB each | Week 8 |
| `iac-cp1`, `iac-w1` | 2 | 2 each | 4 GB each | 20 GB each | Week 34 |

A comfortable host has 8 or more cores, 64 GB of RAM and 300 GB of free SSD space under `/var/lib/libvirt/images`, `/srv/nfs` and `/var/lib/rancher`. The busiest moment is the three-control-plane `lab-kubeadm` with Istio running, which needs about 50 GB for the VMs alone.

With 32 GB you can still do the course, but plan around it:
- run one cluster at a time and shut the other down (`sudo virsh shutdown <vm-name>` for each VM, shown in the block below);
- give each worker 8 GB instead of 16 GB, and expect Istio and KubeVirt to feel tight;
- keep `cp2`, `cp3` and `lb1` for the week 9 labs only, then remove them.

To shut a VM down cleanly:

```bash
sudo virsh shutdown worker1
```

## Addresses and names
Pod and Service networks must not overlap each other, the libvirt networks or your home LAN. These values are the ones the week pages use.

| Network | CIDR | Used by |
|---|---|---|
| libvirt `default` (NAT, bridge `virbr0`) | `192.168.122.0/24` | `lab-kubeadm` VMs, gateway and NFS server `192.168.122.1` |
| libvirt `lab-iac` | `192.168.150.0/24` | `lab-iac` VMs, gateway `192.168.150.1`, DNS domain `iac.lab` |
| `lab-k3s` pods | `10.42.0.0/16` | K3s default |
| `lab-k3s` Services | `10.43.0.0/16` | K3s default |
| `lab-kubeadm` pods | `10.244.0.0/16` | `kubeadm init --pod-network-cidr`, week 8 |
| `lab-kubeadm` Services | `10.96.0.0/12` | kubeadm default, week 8 |
| `lab-iac` pods | `10.52.0.0/16` | `--cluster-cidr` in the week 34 K3s server install |
| `lab-iac` Services | `10.53.0.0/16` | `--service-cidr` in the week 34 K3s server install |
| Your home LAN | for example `192.168.1.0/24` | The host's own address, which `lab-k3s` uses as its NFS server |

Do not let Calico fall back to its default pod network of `192.168.0.0/16`: it overlaps both libvirt networks. Week 8 sets `10.244.0.0/16` explicitly for this reason.

Fixed addresses on the `default` network:

| Name | Address | Notes |
|---|---|---|
| `lb1` | `192.168.122.10` | HAProxy, week 9 |
| `cp1` | `192.168.122.11` | Also answers to `cp.lab` until week 9 day 4 |
| `cp2`, `cp3` | `192.168.122.12`, `192.168.122.13` | Week 9 |
| `worker1`, `worker2` | `192.168.122.21`, `192.168.122.22` | Week 8 |
| MetalLB pool | `192.168.122.200` to `192.168.122.220` | LoadBalancer addresses, week 16 |

Fixed addresses on the `lab-iac` network: `iac-cp1` is `192.168.150.11` and `iac-w1` is `192.168.150.21`.

Naming conventions:
- Short host names (`cp1`, `worker1`, `iac-cp1`) are written to `infra/hosts` and copied into `/etc/hosts` on the host and in each VM. `cp.lab` is the API endpoint name for `lab-kubeadm`, so it can move from `cp1` to `lb1` without touching kubeconfigs.
- Application hostnames use `*.lab.test` (for example `rocky1.lab.test`). Add them to the `/etc/hosts` of the machine where you run the browser or `curl`, pointing at the Ingress or Gateway address.
- kubectl contexts are named after the cluster: `lab-k3s`, `lab-kubeadm`, `lab-iac`. The installers use generic names (K3s's is `default`, kubeadm's is `kubernetes-admin@kubernetes`), so each one is renamed when you first set it up: `lab-k3s` in week 1, `lab-kubeadm` in week 8, and `lab-iac` by week 34's kubeconfig script. A K3s reinstall writes `default` again, so rename it after every reinstall.
- Each VM gets a fixed MAC address so its DHCP reservation survives a rebuild. The two networks spell the last part differently:
  - on `default` (week 8's scripts): `52:54:00:6b:00:NN`, where `NN` is the address's last number converted to hex, so `cp1` (`.11`) is `52:54:00:6b:00:0b`;
  - on `lab-iac` (week 34's Terraform): `52:54:00:1a:c0:NN`, where `NN` is the last number copied as it is, so `iac-cp1` (`.11`) is `52:54:00:1a:c0:11` and `iac-w1` (`.21`) is `52:54:00:1a:c0:21`.

## NFS export for lab-k3s
Storage weeks (6 and 24) use an NFS export on the host, served to K3s by the NFS CSI driver. The kubeadm cluster gets its own export, `/srv/nfs/kubeadm`, in week 11, and week 9 keeps backups in `/srv/nfs/backups`.

Run these on the host. Stop after the `HOST_IP` line and check it printed your LAN address (for example `192.168.1.50`), not a `10.42.x.x` or `192.168.122.1` one; if it did not, set it by hand (`HOST_IP=192.168.1.50`) before carrying on.

```bash
sudo dnf install -y nfs-utils
sudo mkdir -p /srv/nfs/k3s
HOST_IP=$(hostname -I | awk '{print $1}'); echo $HOST_IP
echo "/srv/nfs/k3s ${HOST_IP}(rw,sync,no_subtree_check,no_root_squash)" | sudo tee /etc/exports.d/k3s.exports
sudo systemctl enable --now nfs-server
sudo exportfs -rav
sudo firewall-cmd --permanent --add-service=nfs && sudo firewall-cmd --reload
showmount -e $HOST_IP
sudo setsebool -P virt_use_nfs 1
```

`no_root_squash` lets the CSI driver create a folder per volume. `virt_use_nfs` lets containers and QEMU use files on NFS under SELinux. Record the export line and the boolean in `infra/host-nfs.md` in your repo, because you repeat them after a rebuild.

## Nested virtualisation check
KubeVirt on `lab-k3s` uses the host's `/dev/kvm` directly. KubeVirt on `lab-kubeadm` runs inside KVM guests, so the host must allow nested virtualisation and the VMs must use `--cpu host-passthrough`, which week 8 sets.

```bash
virt-host-validate qemu
cat /sys/module/kvm_intel/parameters/nested 2>/dev/null || cat /sys/module/kvm_amd/parameters/nested
```

`Y` or `1` means nested virtualisation is on. If you see `N` or `0`, enable it for your CPU vendor (run only the block for your CPU), shut down every VM, and reload the module:

```bash
# Intel
echo "options kvm_intel nested=1" | sudo tee /etc/modprobe.d/kvm-nested.conf
sudo modprobe -r kvm_intel && sudo modprobe kvm_intel
# AMD
echo "options kvm_amd nested=1" | sudo tee /etc/modprobe.d/kvm-nested.conf
sudo modprobe -r kvm_amd && sudo modprobe kvm_amd
```

If the module is in use, reboot the host instead. Guests then need a cold restart (shut down and start), not a reboot, to pick up the CPU flag. Inside a worker, run this. It should print a number above zero:

```bash
grep -cE 'vmx|svm' /proc/cpuinfo
```

## Where things live in the repo
Everything is committed to the private `k8s-lab` repo:

```text
k8s-lab/
  README.md
  notes/        # one markdown file per week
  phase-01-foundations/ … phase-07-gitops/
  clusters/     # lab-k3s/, lab-kubeadm/ and lab-iac/ config
  apps/         # Kustomize base and overlays per app
  infra/        # cloud-init, hosts file and VM scripts
  iac/          # Terraform modules and Terragrunt units (phase 8)
  drills/       # tasks and break/fix scenarios; solutions in drills/solutions/<domain>/
```

Next: read the [git workflow](#git) if you want the ideas first, or go straight to [week 1](#week-1).
