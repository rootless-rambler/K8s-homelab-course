---
week: 34
phase: 8
title: Capstone: lab-iac from code
short: lab-iac capstone
cluster: lab-iac (KVM VMs), state on lab-k3s
branch: phase-08/week-34-lab-iac
summary: Build lab-iac, a disposable K3s cluster in KVM VMs, entirely from Terraform and Terragrunt. A network unit creates the libvirt network and the Rocky Linux 10 base image, a VMs unit boots the nodes with cloud-init, and an add-ons unit uses the helm provider to bootstrap Argo CD. Add `fmt`, `validate`, `tflint` and `plan` checks to pre-commit and CI, and draw the line between Terraform and GitOps.
lede: In week 8 you built VMs with shell scripts. This week you replace them with code that knows what it built. Three Terragrunt units create a network, two VMs running K3s and an Argo CD bootstrap, all with one command and all destroyable with another. You finish by rebuilding the cluster from a clean clone and tagging `phase-08-complete`.
links: tflibvirt libvirtgh tgdep boot
---
The libvirt provider (`dmacvicar/libvirt`) was rewritten for v0.9: its schema now mirrors libvirt's XML closely, and code written for v0.8 or earlier doesn't work with it. The code on this page follows the v0.9 docs. Pin the provider version you install, keep its docs for that version open, and expect attribute names to differ from older blog posts.

Each day has the same shape as before: **Learn** (read it first), **Do** (steps with what you should see), **Check yourself**. If a day needs you to read something on another website, a box at the top of that day says so in bold.

### What you'll have by Sunday
- Modules `libvirt-network`, `k3s-vms` and `cluster-addons`, and units `iac/live/lab-iac/{network,vms,addons}` with state on lab-k3s.
- lab-iac (one K3s server, one agent) built and destroyed with `terragrunt run --all`, with Argo CD bootstrapped and syncing an app.
- `ci/iac-check.sh` run by pre-commit and GitHub Actions, a pre-push plan, a README section on where Terraform stops, and the tag `phase-08-complete`.

## Day 1: The libvirt provider, the network and the base image
Goal: Prepare the host for the libvirt provider, and create the lab-iac network and the Rocky Linux 10 base image from a Terragrunt unit.

:::note
**Outside reading needed today: the libvirt provider's own docs for `libvirt_network` and `libvirt_volume`, for the exact version you install** (on the Terraform Registry under `dmacvicar/libvirt`, choosing your version in the version picker; about 15 minutes). Why: the provider was rewritten at v0.9 and its attribute names follow libvirt's XML, which is still settling between releases. This page explains the ideas and gives code written against the v0.9 docs, but attribute names may differ in the version you get. When `terraform validate` rejects a name, the docs page for your version is the answer. Most blog posts show the old v0.8 schema; ignore those.
:::

### Learn (25 min)

#### The problem: week 8's scripts don't remember
In week 8 you built VMs with `virt-install` and shell scripts. They worked, but a script only knows how to *do* something. Run it twice and it tries to create the VM twice. Change a VM's memory and the script has no idea the old VM exists. Delete a VM and you need a second script. This week you hand the same job to Terraform, which keeps a state, plans the difference and can destroy exactly what it built.

#### A provider is a translator
Terraform doesn't know what a VM is. A **provider** is a plugin that translates between Terraform's resources and one system's API. The `dmacvicar/libvirt` provider translates into libvirt, the VM manager you met in week 8 (the thing `virsh` talks to). Think of an interpreter at a meeting: you speak HCL, libvirt speaks XML, and the provider sits between you. Where it breaks: a good interpreter smooths over differences in meaning. This provider deliberately doesn't. Since v0.9 its attributes mirror libvirt's XML almost one to one, so if you know the XML you can guess the HCL, and if libvirt wants a unit (KiB vs MiB) you must give it.

#### Four resources, four libvirt objects

```text How the resources map to what you used in week 8
Terraform resource         libvirt object          week 8 equivalent
libvirt_network        ->  a virtual network       virsh net-define / net-update (DHCP reservations)
libvirt_volume         ->  a disk file in a pool   curl the image / qemu-img create -b
libvirt_cloudinit_disk ->  a small seed ISO        cloud-localds / virt-install --cloud-init
libvirt_domain         ->  a VM                    virt-install
```

Today uses the first two. Tomorrow uses the other two.

The provider connects with a **connection URI**, `qemu:///system`: "the system-wide libvirt on this machine", the same place your week 8 VMs live. Using it without `sudo` needs your user in the `libvirt` group.

#### The base image and overlays
A `libvirt_volume` can be created by downloading a URL into a **storage pool** (a folder libvirt manages, here `default` at `/var/lib/libvirt/images`). That's the Rocky Linux 10 GenericCloud image, downloaded once. Tomorrow each VM gets its own small **overlay** disk whose `backing_store` points at it: reads come from the base, writes go to the overlay. That's exactly `qemu-img create -b` from week 8, written as a resource.

#### Why both units read one `nodes` map
Fixed addresses come from **DHCP reservations** in the network: "the machine with MAC `52:54:00:1a:c0:11` always gets `192.168.150.11`". The network unit writes those reservations. The VMs unit (tomorrow) gives each VM its MAC. If the two disagree, a VM gets a random address. So both units read the same `nodes` map from `lab-iac/env.hcl`: one source of truth, two readers.

lab-iac gets its own network, `192.168.150.0/24`, so it can never collide with lab-kubeadm on `default` (`192.168.122.0/24`). The addresses and MACs below come from the [Homelab baseline](#baseline) page.

#### The network resource, annotated
This is the heart of the reference solution. Check each name against your provider version's docs.

```hcl libvirt_network, annotated
resource "libvirt_network" "this" {
  name      = var.network.name                  # "lab-iac": what virsh net-list shows
  autostart = true                              # start with the host
  forward   = { mode = "nat" }                  # NAT to the internet, like "default"
  domain    = { name = var.network.domain }     # DNS domain "iac.lab"
  ips = [{                                      # an attribute (with =), not a block, in v0.9
    address = cidrhost(var.network.cidr, 1)     # 192.168.150.1, the host's address on this network
    prefix  = tonumber(split("/", var.network.cidr)[1])   # 24
    dhcp = {
      ranges = [{ start = cidrhost(var.network.cidr, 100), end = cidrhost(var.network.cidr, 199) }]
      hosts  = [for name, n in var.nodes : { name = name, mac = n.mac, ip = n.ip }]   # one reservation per node
    }
  }]
}
```

`cidrhost("192.168.150.0/24", 1)` is a Terraform function that returns the first host address, `192.168.150.1`. The `for` expression turns the `nodes` map into a list of reservations.

#### Words you just met

| Word | Plain meaning |
|---|---|
| libvirt provider | Terraform plugin that manages KVM VMs through libvirt |
| Connection URI | Which libvirt to talk to; `qemu:///system` is the system one |
| Storage pool | A folder libvirt manages disk files in (`default`) |
| Volume | One disk file in a pool |
| Base image / overlay | Shared read-only disk / small per-VM disk on top of it |
| DHCP reservation | "This MAC always gets this IP" |
| `cidrhost()` | Function that picks the Nth address in a range |

### Do
1. **Prepare the host.** Start the branch and add yourself to the `libvirt` group:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-08/week-34-lab-iac
   sudo usermod -aG libvirt "$USER"
   ```
   **Log out and back in** (or reboot) so the new group applies; a new terminal tab is not enough. Then check access without sudo, make sure a `default` storage pool exists, and check free memory:
   ```bash
   id -nG | grep -qw libvirt && echo "in libvirt group"
   virsh -c qemu:///system list --all
   virsh -c qemu:///system pool-info default || {
     virsh -c qemu:///system pool-define-as default dir --target /var/lib/libvirt/images
     virsh -c qemu:///system pool-start default
     virsh -c qemu:///system pool-autostart default; }
   free -g
   ```
   You should see `in libvirt group`, your week 8 VMs listed (no permission error), `pool-info` showing `State: running`, and in `free -g` at least 9 GB in the `available` column for two 4 GiB VMs. If not, shut lab-kubeadm down (repeat for each of its VMs, such as `cp1`, `worker1`, `worker2`):
   ```bash
   virsh -c qemu:///system shutdown cp1
   ```
   If `virsh list` says `authentication unavailable` or `permission denied`, the group hasn't applied: log out fully and in again.

2. **Add the lab-iac environment and a libvirt provider include.**
   ```hcl iac/live/lab-iac/env.hcl
   locals {
     env = "lab-iac"
     network = {
       name   = "lab-iac"
       cidr   = "192.168.150.0/24"
       domain = "iac.lab"
     }
     nodes = {
       "iac-cp1" = { role = "server", ip = "192.168.150.11", mac = "52:54:00:1a:c0:11", vcpu = 2, memory_mib = 4096 }
       "iac-w1"  = { role = "agent", ip = "192.168.150.21", mac = "52:54:00:1a:c0:21", vcpu = 2, memory_mib = 4096 }
     }
   }
   ```
   ```hcl iac/live/_common/libvirt-provider.hcl
   generate "libvirt_provider" {
     path      = "libvirt-provider.tf"
     if_exists = "overwrite_terragrunt"
     contents  = <<-EOF
       provider "libvirt" {
         uri = "qemu:///system"
       }
     EOF
   }
   ```
   This environment has no Kubernetes units talking to lab-k3s, so it doesn't include `k8s-providers.hcl`. State still goes to lab-k3s through `root.hcl`.

3. **Write the module and the unit.** Write `iac/modules/libvirt-network`: the `libvirt_network` above, plus a `libvirt_volume` for the base image, and outputs `network_name`, `pool` and `base_volume_path`. Then the unit `iac/live/lab-iac/network/terragrunt.hcl`, which includes `root.hcl` and the libvirt include and passes `network`, `nodes` and the image URL as inputs. The image is the one from week 8: `https://dl.rockylinux.org/pub/rocky/10/images/x86_64/Rocky-10-GenericCloud-Base.latest.x86_64.qcow2`. The reference is at the end of the day. Before applying, check the attribute names:
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac/network
   terragrunt run -- validate
   ```
   You should see `Success! The configuration is valid.` An error like `An argument named "ips" is not expected here` or `Unsupported block type` means your provider version names that attribute differently: look it up in the docs page from today's reading.

4. **Apply and look at the result with virsh.**
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac/network
   terragrunt apply           # 2 to add; the image download takes a few minutes
   grep -A3 'dmacvicar/libvirt' $(find .terragrunt-cache -name .terraform.lock.hcl | head -1)
   virsh -c qemu:///system net-list --all
   virsh -c qemu:///system net-dumpxml lab-iac
   virsh -c qemu:///system vol-list default | grep lab-iac
   ```
   You should see the lock file's `version = "0.9.x"`, the network `lab-iac` `active` with `autostart yes`, and XML containing roughly:
   ```text Expected output, roughly
   <ip address='192.168.150.1' prefix='24'>
     <dhcp>
       <range start='192.168.150.100' end='192.168.150.199'/>
       <host mac='52:54:00:1a:c0:11' name='iac-cp1' ip='192.168.150.11'/>
       <host mac='52:54:00:1a:c0:21' name='iac-w1' ip='192.168.150.21'/>
     </dhcp>
   </ip>
   ```
   Read it against your HCL: every attribute became an XML attribute. Pin the exact provider version you saw in the module's `required_providers` (for example `version = "0.9.1"`, or `~> 0.9.1`): with a provider this young, an unplanned upgrade is the most likely thing to break your build.

5. **Break it: overlap the default network.** In `env.hcl`, change `cidr` to `192.168.122.0/24` and plan, then apply:
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac/network
   terragrunt plan
   terragrunt apply
   ```
   The plan shows the network will be **replaced** (a network's address can't change in place). The apply fails with a libvirt error, roughly `internal error: Network is already in use by interface virbr0`. What it teaches: Terraform plans happily, but libvirt refuses an overlapping range at apply time, which is one reason the baseline gives lab-iac its own CIDR. Put `192.168.150.0/24` back and apply until the plan is clean.

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add iac && git commit -m "feat: lab-iac network and base image with the libvirt provider"
   ```

:::details Stuck? Reference solution (check the attribute names against the docs for your provider version)
```hcl iac/modules/libvirt-network/main.tf
terraform {
  required_version = ">= 1.6"
  required_providers {
    libvirt = {
      source  = "dmacvicar/libvirt"
      version = "~> 0.9.0" # v0.9 is a rewrite; pin what you tested
    }
  }
}

variable "network" {
  type = object({ name = string, cidr = string, domain = string })
}

variable "nodes" {
  type = map(object({
    role       = string
    ip         = string
    mac        = string
    vcpu       = number
    memory_mib = number
  }))
}

variable "pool" {
  type    = string
  default = "default"
}

variable "base_image_url" {
  type = string
}

resource "libvirt_network" "this" {
  name      = var.network.name
  autostart = true
  forward   = { mode = "nat" }
  domain    = { name = var.network.domain }
  ips = [{
    address = cidrhost(var.network.cidr, 1)
    prefix  = tonumber(split("/", var.network.cidr)[1])
    dhcp = {
      ranges = [{ start = cidrhost(var.network.cidr, 100), end = cidrhost(var.network.cidr, 199) }]
      hosts  = [for name, n in var.nodes : { name = name, mac = n.mac, ip = n.ip }]
    }
  }]
}

resource "libvirt_volume" "base" {
  name   = "lab-iac-rocky10-base.qcow2"
  pool   = var.pool
  target = { format = { type = "qcow2" } }
  create = { content = { url = var.base_image_url } }
}

output "network_name" {
  value = libvirt_network.this.name
}

output "pool" {
  value = libvirt_volume.base.pool
}

output "base_volume_path" {
  value = libvirt_volume.base.path
}
```
```hcl iac/live/lab-iac/network/terragrunt.hcl
include "root" {
  path   = find_in_parent_folders("root.hcl")
  expose = true
}

include "libvirt" {
  path = "${get_repo_root()}/iac/live/_common/libvirt-provider.hcl"
}

terraform {
  source = "${get_repo_root()}/iac/modules/libvirt-network"
}

inputs = {
  network        = include.root.locals.env_vars.locals.network
  nodes          = include.root.locals.env_vars.locals.nodes
  base_image_url = "https://dl.rockylinux.org/pub/rocky/10/images/x86_64/Rocky-10-GenericCloud-Base.latest.x86_64.qcow2"
}
```
State goes to the Secret `tfstate-default-lab-iac-network` on lab-k3s through `root.hcl`. The first apply takes a while because the provider downloads the image into the pool. To save bandwidth, `url` may also accept a local file such as your week 8 `/var/lib/libvirt/images/rocky10-base.qcow2`; check the docs for the form your version wants.
:::

### Check yourself

:::details Why does the VMs unit need the same `nodes` map as the network unit?
The network holds the MAC-to-IP reservations and the VMs carry the MACs. If they read different data, a VM's MAC has no reservation and it gets a random address from the DHCP range.
:::

:::details What's the difference between the base volume and a VM's disk?
The base volume is the downloaded Rocky image, shared and only read. Each VM's disk is a small overlay that points at it and stores only that VM's changes.
:::

:::details What changed in the libvirt provider at v0.9, and how did you pin the version?
It was rewritten so its schema mirrors libvirt's XML, with nested settings as attributes (`ips = [...]`) rather than the old blocks, and v0.8 code doesn't work with it. You pin the exact version from the lock file in the module's `required_providers`.
:::

:::details Why did the overlapping CIDR fail at apply and not at plan?
Terraform doesn't know which ranges libvirt already uses; only libvirt checks that, when the network is created.
:::

Docs: tflibvirt libvirtgh libvirtnet rockyimg tgincludes

## Day 2: VMs with cloud-init and K3s
Goal: Boot two Rocky Linux 10 VMs from the base image with cloud-init, install K3s on them, and get a kubeconfig for lab-iac out of Terraform.

:::note
**Outside reading needed today: the libvirt provider's docs for `libvirt_domain` and `libvirt_cloudinit_disk`, for the version you pinned yesterday** (Terraform Registry, `dmacvicar/libvirt`, about 15 minutes). Why: the domain schema is the largest and least settled part of the v0.9 rewrite. Today's reference code follows the v0.9 docs, but if `validate` rejects a name, that docs page is the only reliable answer.
:::

### Learn (25 min)

#### The problem: a VM is three things, and one of them is a script
In week 8 a VM needed a disk, a cloud-init seed and a `virt-install` command, then you SSHed in to install Kubernetes. Here, Terraform builds the first three for each node, and cloud-init does the installing on first boot. That leaves one gap: after the VMs boot, *something* must fetch the K3s kubeconfig so the next unit can talk to the cluster. Terraform has no resource for "log into a VM and copy a file".

#### A flat-pack kit per node
Think of each node as a flat-pack furniture kit with three parts:
- the **board** (the overlay disk on top of the base image),
- the **instruction sheet** (the cloud-init ISO: user, SSH key, "install K3s"),
- the **frame** that holds them together and plugs into the network (the `libvirt_domain`, with a fixed MAC).

The VM assembles itself on first boot by following the instruction sheet. Where it breaks: furniture doesn't need to know where the other furniture is. The agent node must find the server, so its instructions include the server's IP and a shared **token** (a password the agent shows to join).

```text What the VMs unit builds, per node
random_password.k3s_token ─────────────────────────────┐ (one, shared)
libvirt_volume.disk["iac-cp1"]   overlay on the base   │
libvirt_cloudinit_disk.seed      user-data from a  ◀───┘  templatefile()
libvirt_volume.seed              the ISO, put in the pool
libvirt_domain.node["iac-cp1"]   2 vCPU, 4096 MiB, MAC 52:54:00:1a:c0:11
            ... the same for iac-w1 ...
terraform_data.kubeconfig        runs a script on the host: wait for K3s, copy kubeconfig
```

#### cloud-init from a template
The cloud-init file differs per node (hostname, IP, server or agent). `templatefile(path, vars)` reads a file and fills in `${name}` placeholders from a map. `%{ if role == "server" ~}` ... `%{ else ~}` ... `%{ endif ~}` are template directives: only one of the two install lines ends up in each node's file. The `~` trims the newline after the directive so the YAML stays tidy.

The server installs K3s with two extra flags: `--cluster-cidr 10.52.0.0/16 --service-cidr 10.53.0.0/16`. K3s's defaults (`10.42.0.0/16`, `10.43.0.0/16`) are what lab-k3s already uses; different ranges keep the clusters distinct if you ever route between them. `--node-ip` makes K3s use the lab-iac address, not some other interface.

#### Two traps in the domain
- **Memory units.** libvirt's default memory unit is KiB. The provider passes your number straight into the XML, so `memory = 4096` without `memory_unit = "MiB"` gives a 4 MiB VM that can't boot.
- **CPU mode.** `cpu = { mode = "host-passthrough" }` gives the VM your real CPU's features. Rocky Linux 10 needs x86-64-v3, which a default emulated CPU may not offer (week 8 hit the same).

#### The provisioner: a last resort, used on purpose
A **provisioner** runs a command when a resource is created (or destroyed). A `terraform_data` resource is an empty resource that exists to hang such things on. `local-exec` runs the command *on your host*. Here it runs `fetch-kubeconfig.sh`: wait until K3s writes `/etc/rancher/k3s/k3s.yaml` on the server, copy it over SSH, change `127.0.0.1` to the server's IP and rename the context `default` to `lab-iac`, then wait until all nodes are `Ready`.

HashiCorp calls provisioners a last resort, because Terraform can't see or plan what the script does. It's acceptable here because it bridges to the next unit and nothing else needs it. `triggers_replace` makes the script run again whenever any domain is recreated.

The K3s token and the kubeconfig both end up in state. That's acceptable for a disposable lab whose state sits in an access-controlled namespace; write it down as a known trade-off.

#### Words you just met

| Word | Plain meaning |
|---|---|
| `libvirt_domain` | A VM |
| `libvirt_cloudinit_disk` | Builds a cloud-init seed ISO from user-data and meta-data |
| `templatefile()` | Reads a file and fills in `${...}` placeholders |
| K3s token | Shared secret an agent shows to join the server |
| Provisioner | A command run when a resource is created or destroyed |
| `terraform_data` | An empty resource for provisioners and triggers |
| `host-passthrough` | VM sees the host CPU's real features |

### Do
1. **Write the module.** Create `iac/modules/k3s-vms` with `versions.tf` (libvirt pinned as on Day 1, and `hashicorp/random`), `variables.tf`, the cloud-init template, the kubeconfig script, `main.tf` and `outputs.tf`. Start from the reference at the end of the day if the v0.9 domain schema stops you; type it rather than paste it, reading each line. Make the script executable:
   ```bash
   chmod +x ~/k8s-lab/iac/modules/k3s-vms/fetch-kubeconfig.sh
   ```

2. **Add the unit, depending on the network unit.**
   ```hcl iac/live/lab-iac/vms/terragrunt.hcl
   include "root" {
     path   = find_in_parent_folders("root.hcl")
     expose = true
   }

   include "libvirt" {
     path = "${get_repo_root()}/iac/live/_common/libvirt-provider.hcl"
   }

   terraform {
     source = "${get_repo_root()}/iac/modules/k3s-vms"
   }

   dependency "network" {
     config_path = "../network"
     mock_outputs = {
       network_name     = "mock-network"
       pool             = "default"
       base_volume_path = "/var/lib/libvirt/images/mock.qcow2"
     }
     mock_outputs_allowed_terraform_commands = ["validate", "plan"]
   }

   inputs = {
     network_name     = dependency.network.outputs.network_name
     pool             = dependency.network.outputs.pool
     base_volume_path = dependency.network.outputs.base_volume_path
     nodes            = include.root.locals.env_vars.locals.nodes             # the same map the network used
     domain           = include.root.locals.env_vars.locals.network.domain
     ssh_public_key   = trimspace(file("${get_env("HOME")}/.ssh/id_ed25519.pub"))  # your key, read at plan time
     kubeconfig_path  = "${get_env("HOME")}/.kube/lab-iac.yaml"
   }
   ```
   `get_env("HOME")` is a Terragrunt function that reads an environment variable; `file()` reads your public key. If your key has another name, change the path.

3. **Apply and watch the nodes come up.**
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac/vms
   terragrunt apply
   ```
   Read the plan before typing `yes`: roughly `Plan: 10 to add` (token, two disks, two seeds, two seed ISOs, two domains, the kubeconfig resource; the exact count depends on your module). During the apply you'll see the script's lines, `waiting for K3s on 192.168.150.11 (3/60)`, then `waiting for 2 Ready nodes`, for a few minutes. Then:
   ```bash
   virsh -c qemu:///system list
   virsh -c qemu:///system net-dhcp-leases lab-iac
   ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null lab@192.168.150.11 'cloud-init status --long; sudo k3s kubectl get nodes'
   kubectl --kubeconfig ~/.kube/lab-iac.yaml get nodes -o wide
   ```
   You should see both VMs `running`, leases for `.11` and `.21`, `status: done` from cloud-init, and two nodes:
   ```text Expected output, roughly
   NAME      STATUS   ROLES                  AGE   VERSION        INTERNAL-IP      ...
   iac-cp1   Ready    control-plane,master   3m    v1.3x.y+k3s1   192.168.150.11   ...
   iac-w1    Ready    <none>                 2m    v1.3x.y+k3s1   192.168.150.21   ...
   ```
   If the script times out waiting for K3s, watch the boot on the serial console (leave with `Ctrl+]`):
   ```bash
   virsh -c qemu:///system console iac-cp1
   ```
   then, inside the VM, read what failed:
   ```bash
   sudo cloud-init status --long
   sudo journalctl -u k3s
   ```
   A VM that never gets an IP usually has a MAC that doesn't match the reservation.

4. **Read the XML the provider wrote.**
   ```bash
   virsh -c qemu:///system dumpxml iac-cp1 | less
   ```
   Find `<memory unit='KiB'>4194304</memory>` (4096 MiB, converted), `<cpu mode='host-passthrough'`, two `<disk>` entries (the overlay on `vda`, the seed ISO as a `cdrom`) and `<mac address='52:54:00:1a:c0:11'/>`. Each one is a line of your HCL. Press `q` to quit.

5. **Break it: a MAC that doesn't match.** Change `iac-w1`'s `mac` in `env.hcl` (say `...:c0:99`) and apply only the VMs unit:
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac/vms && terragrunt apply
   ```
   Then look at the leases:
   ```bash
   virsh -c qemu:///system net-dhcp-leases lab-iac
   ```
   The agent has an address from the `.100`-`.199` range instead of `.21`, because the network unit, which you didn't apply, still reserves `.21` for the old MAC. K3s on it was also told `--node-ip 192.168.150.21`, which the VM doesn't have, so it won't join properly. What it teaches: two units sharing data must be applied together. Put the MAC back and apply the whole stack, which is how any change to `env.hcl` should be applied:
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac && terragrunt run --all -- apply
   ```

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add iac && git commit -m "feat: lab-iac VMs with cloud-init and K3s"
   ```
   `~/.kube/lab-iac.yaml` is outside the repo, so it can't be committed by accident.

:::details Stuck? Reference solution (check the attribute names against the docs for your provider version)
```yaml iac/modules/k3s-vms/cloud-init.yaml.tftpl
#cloud-config
hostname: ${hostname}
fqdn: ${hostname}.${domain}
users:
  - name: lab
    groups: wheel
    sudo: ALL=(ALL) NOPASSWD:ALL
    shell: /bin/bash
    ssh_authorized_keys:
      - ${ssh_key}
runcmd:
  - systemctl disable --now firewalld || true
%{ if role == "server" ~}
  - curl -sfL https://get.k3s.io | INSTALL_K3S_CHANNEL=${k3s_channel} K3S_TOKEN=${token} sh -s - server --node-ip ${ip} --cluster-cidr 10.52.0.0/16 --service-cidr 10.53.0.0/16 --tls-san ${ip} --write-kubeconfig-mode 0644
%{ else ~}
  - curl -sfL https://get.k3s.io | INSTALL_K3S_CHANNEL=${k3s_channel} K3S_URL=https://${server_ip}:6443 K3S_TOKEN=${token} sh -s - agent --node-ip ${ip}
%{ endif ~}
```
```bash iac/modules/k3s-vms/fetch-kubeconfig.sh
#!/bin/bash
# usage: fetch-kubeconfig.sh SERVER_IP OUTPUT_PATH NODE_COUNT
set -euo pipefail
IP=$1 OUT=$2 N=$3
SSH="ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=5 -o LogLevel=ERROR lab@$IP"
for i in $(seq 1 60); do
  $SSH 'test -f /etc/rancher/k3s/k3s.yaml' 2>/dev/null && break
  echo "waiting for K3s on $IP ($i/60)"; sleep 10
done
mkdir -p "$(dirname "$OUT")"
$SSH 'cat /etc/rancher/k3s/k3s.yaml' | sed -e "s/127.0.0.1/$IP/" -e 's/: default$/: lab-iac/' > "$OUT"
chmod 600 "$OUT"
for i in $(seq 1 60); do
  [ "$(KUBECONFIG="$OUT" kubectl get nodes --no-headers 2>/dev/null | grep -c ' Ready')" -ge "$N" ] && exit 0
  echo "waiting for $N Ready nodes ($i/60)"; sleep 10
done
echo "nodes not Ready in time" >&2; exit 1
```
```hcl iac/modules/k3s-vms/main.tf
locals {
  server_name = one([for name, n in var.nodes : name if n.role == "server"])
  server_ip   = var.nodes[local.server_name].ip
}

resource "random_password" "k3s_token" {
  length  = 48
  special = false
}

resource "libvirt_volume" "disk" {
  for_each      = var.nodes
  name          = "${each.key}.qcow2"
  pool          = var.pool
  capacity      = var.disk_gib
  capacity_unit = "GiB"
  target        = { format = { type = "qcow2" } }
  backing_store = {
    path   = var.base_volume_path
    format = { type = "qcow2" }
  }
}

resource "libvirt_cloudinit_disk" "seed" {
  for_each = var.nodes
  name     = "${each.key}-seed"
  user_data = templatefile("${path.module}/cloud-init.yaml.tftpl", {
    hostname    = each.key
    domain      = var.domain
    role        = each.value.role
    ip          = each.value.ip
    server_ip   = local.server_ip
    token       = random_password.k3s_token.result
    ssh_key     = var.ssh_public_key
    k3s_channel = var.k3s_channel
  })
  meta_data = yamlencode({ instance-id = each.key, local-hostname = each.key })
}

resource "libvirt_volume" "seed" {
  for_each = var.nodes
  name     = "${each.key}-seed.iso"
  pool     = var.pool
  create   = { content = { url = libvirt_cloudinit_disk.seed[each.key].path } }
}

resource "libvirt_domain" "node" {
  for_each    = var.nodes
  name        = each.key
  type        = "kvm"
  vcpu        = each.value.vcpu
  memory      = each.value.memory_mib
  memory_unit = "MiB"
  running     = true
  cpu         = { mode = "host-passthrough" }
  features    = { acpi = true }
  os = {
    type         = "hvm"
    type_arch    = "x86_64"
    type_machine = "q35"
  }
  devices = {
    disks = [
      {
        source = { volume = { pool = var.pool, volume = libvirt_volume.disk[each.key].name } }
        target = { bus = "virtio", dev = "vda" }
        driver = { type = "qcow2" }
      },
      {
        device = "cdrom"
        source = { volume = { pool = var.pool, volume = libvirt_volume.seed[each.key].name } }
        target = { bus = "sata", dev = "sda" }
      }
    ]
    interfaces = [{
      type   = "network"
      model  = { type = "virtio" }
      mac    = { address = each.value.mac }
      source = { network = { network = var.network_name } }
    }]
    consoles = [{
      source = { pty = {} }
      target = { type = "serial", port = 0 }
    }]
  }
}

resource "terraform_data" "kubeconfig" {
  input            = var.kubeconfig_path
  triggers_replace = [for d in libvirt_domain.node : d.id]

  provisioner "local-exec" {
    command = "bash ${path.module}/fetch-kubeconfig.sh ${local.server_ip} ${var.kubeconfig_path} ${length(var.nodes)}"
  }

  provisioner "local-exec" {
    when    = destroy
    command = "rm -f ${self.input}"
  }
}
```
```hcl iac/modules/k3s-vms/outputs.tf
output "kubeconfig_path" {
  value      = terraform_data.kubeconfig.output
  depends_on = [terraform_data.kubeconfig]
}

output "server_ip" {
  value = local.server_ip
}
```
`variables.tf` declares `network_name`, `pool`, `base_volume_path`, `nodes` (the same object type as the network module), `domain`, `ssh_public_key`, `kubeconfig_path`, `k3s_channel` (default `"stable"`) and `disk_gib` (default `20`, larger than the image's virtual size). `versions.tf` requires `dmacvicar/libvirt` (pinned as on Day 1) and `hashicorp/random`. In the template, `${token}` is used inside a shell command, which is why the token is generated with `special = false`.
:::

### Check yourself

:::details What would `memory = 4096` without `memory_unit` have given you, and why?
A 4 MiB VM, because libvirt's default unit is KiB and the provider passes the number straight into the XML. It wouldn't boot.
:::

:::details Which value connects the agent to the server, and where else is it stored?
The K3s token from `random_password`, plus the server IP in `K3S_URL`. The token is also in the cloud-init ISO and in the Terraform state on lab-k3s.
:::

:::details Why does the kubeconfig come from a provisioner rather than a resource, and what's the cost of that?
No resource can log into a VM and copy a file, so a `local-exec` script does it. The cost: Terraform can't plan or see what the script does, it only knows whether it exited successfully.
:::

:::details Why does lab-iac use different pod and Service ranges from lab-k3s?
So the two clusters never overlap, which matters if you ever route between them. K3s's defaults are already used by lab-k3s.
:::

Docs: tflibvirt libvirtdom cloudinitex k3sconfig tftemplate tfdatares

## Day 3: Cluster add-ons and the GitOps handoff
Goal: Bootstrap Argo CD on lab-iac with the helm provider and hand the apps to it, and decide where Terraform's job ends.

:::note
**Outside reading needed today: none.** Everything you need is on this page; you met Argo CD and the app of apps in phase 7.
:::

### Learn (25 min)

#### The problem: two tools that both want to be in charge
You now have a bare K3s cluster built by Terraform. Apps should run on it. You could add a `helm_release` per app to Terraform, and you already know how to run them with Argo CD from phase 7. If you do both for the same app, they fight: Terraform sets replicas to 2, Argo CD syncs git which says 3, Terraform's next plan "fixes" it back to 2, forever. You need a clear line.

#### Builders and tenants
Think of a block of flats. The **builder** (Terraform) puts up the building, connects water and power, and hands the keys to a **building manager** (Argo CD). From then on the manager runs the place day to day: tenants move in and out, rooms get redecorated, all following the rulebook in git. The builder comes back only for structural work: a new floor, a rebuild. Where it breaks: a real builder leaves. Terraform stays, because it still owns the building and the manager's own installation.

Terraform is good at things with a lifecycle of create, rarely change, destroy: networks, VMs, clusters, and the **bootstrap** a cluster needs before anything else can run. GitOps is good at things that change daily and must match git continuously: apps and their configuration.

#### The handoff on lab-iac
The `addons` unit makes two Helm releases:
1. `argocd`: installs Argo CD itself from the `argo-cd` chart.
2. `root-apps`: installs the `argocd-apps` chart, whose only job is to create Argo CD `Application` objects from its values. Here it creates one Application for podinfo, with automated sync.

From then on Argo CD syncs podinfo from its source and Terraform never touches podinfo's objects. Week 27's app of apps works the same way: the first Application can point at a folder of more Applications.

**Why a chart for the Application, and not `kubernetes_manifest`?** `kubernetes_manifest` asks the cluster about the object's type at **plan** time. On a fresh cluster the `Application` type (a CRD that Argo CD installs) doesn't exist yet, and the plan fails. A Helm release only needs the CRD at **apply** time, after the Argo CD release has installed it. You'll prove this in step 5.

This module configures its own helm provider from the kubeconfig path the VMs unit outputs. In week 32 you learned a child module must not. That rule is about *reusable child modules*. Terragrunt always runs this module as a root module, so it's allowed here; write that reason in a comment.

#### Who owns what
Copy this table into the README in step 6.

| Layer | Owner | Changes when |
|---|---|---|
| libvirt network, base image, VMs, cloud-init | Terraform (Terragrunt units `network`, `vms`) | you resize or rebuild the lab |
| K3s install and the kubeconfig | cloud-init, via the `vms` unit | you change the K3s channel or flags |
| Argo CD install and its first Application | Terraform (`addons` unit, two `helm_release`s) | you upgrade Argo CD or change the bootstrap |
| Everything the Application syncs | Argo CD, from git | any pull request |
| State of every unit | Secrets in the `tfstate` namespace on lab-k3s | every apply |

**Rule: no object has two owners.** If Terraform would have to change something Argo CD syncs, move that object to git. If git would have to create something Argo CD needs in order to start, move it to Terraform.

#### The bootstrap order, from bare host to GitOps

```text Bootstrap order for lab-iac
1. Host ready     libvirt group, default pool, free memory, SSH key, lab-k3s context (holds the state)
2. network unit   libvirt network, DHCP reservations, base image
3. vms unit       overlays, cloud-init ISOs, domains; K3s starts; script writes ~/.kube/lab-iac.yaml
4. addons unit    Argo CD chart, then argocd-apps chart creates the first Application
5. Argo CD        syncs apps from git; from here only pull requests change what runs
6. Day to day     infra change: edit iac/, terragrunt run --all -- apply
                  app change: pull request to git
                  start clean: run --all -- destroy, then apply
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Bootstrap | The minimum a cluster needs before GitOps can take over |
| Handoff | The point where Terraform stops and Argo CD owns things |
| `argocd-apps` chart | A Helm chart that creates Argo CD Applications from values |
| `kubernetes_manifest` | Terraform resource for any Kubernetes object; needs its type at plan time |
| Owner | The one tool allowed to change an object |

### Do
1. **Find the current chart versions and pin them.**
   ```bash
   helm repo add argo https://argoproj.github.io/argo-helm && helm repo update
   helm search repo argo/argo-cd --versions | head -3
   helm search repo argo/argocd-apps --versions | head -3
   helm search repo podinfo/podinfo --versions | head -3
   ```
   You should see a table with `CHART VERSION` and `APP VERSION` columns. Write down the top chart version of each; you'll put them in the unit's inputs. The chart version is what you pin, not the app version.

2. **Write the module and the unit.** `iac/modules/cluster-addons`: a helm provider configured from `var.kubeconfig_path`, an `argo-cd` release, and an `argocd-apps` release that creates an Application for podinfo from its public chart with automated sync. The unit `iac/live/lab-iac/addons/terragrunt.hcl` depends on `../vms` for `kubeconfig_path`. Reference at the end of the day.

3. **Apply, then watch Argo CD take over.**
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac/addons
   terragrunt apply                     # 2 to add
   export KUBECONFIG=~/.kube/lab-iac.yaml
   kubectl -n argocd get pods
   kubectl -n argocd get applications
   kubectl -n podinfo get deploy,pods
   unset KUBECONFIG
   ```
   You should see the Argo CD pods `Running` (server, repo-server, application-controller, redis and others), then:
   ```text Expected output, roughly
   NAME      SYNC STATUS   HEALTH STATUS
   podinfo   Synced        Healthy
   ```
   and a podinfo Deployment in the `podinfo` namespace. Terraform never created that namespace or Deployment: Argo CD did. If the Application shows `OutOfSync` or `Unknown` for a minute, wait; if it stays, this shows the reason under `Status`:
   ```bash
   kubectl --kubeconfig ~/.kube/lab-iac.yaml -n argocd describe application podinfo
   ```
   `unset KUBECONFIG` matters: forget it and your next `kubectl` goes to lab-iac instead of lab-k3s.

4. **Prove who owns what.**
   ```bash
   kubectl --kubeconfig ~/.kube/lab-iac.yaml -n podinfo delete deploy podinfo
   kubectl --kubeconfig ~/.kube/lab-iac.yaml -n podinfo get deploy -w     # Ctrl+C once it's back
   cd ~/k8s-lab/iac/live/lab-iac/addons && terragrunt plan
   ```
   Argo CD's self-heal recreates the Deployment within seconds, and `terragrunt plan` says `No changes`: Terraform never knew it existed. Now change something Terraform does own: set `podinfo_chart_version` to an older version from step 1's list and apply:
   ```bash
   terragrunt apply
   ```
   Terraform updates the Application's values (one `~ update in-place` on `helm_release.root_apps`), and Argo CD rolls out the new version.

5. **Break it: try `kubernetes_manifest` on a fresh cluster.** Destroy the add-ons, then delete the Argo CD CRDs, which the chart deliberately leaves behind on uninstall:
   ```bash
   terragrunt destroy
   kubectl --kubeconfig ~/.kube/lab-iac.yaml delete crd applications.argoproj.io applicationsets.argoproj.io appprojects.argoproj.io
   ```
   Then add the `hashicorp/kubernetes` provider to the module (configured from the same kubeconfig) and replace the `root_apps` release with a `kubernetes_manifest` describing the same Application (`apiVersion: argoproj.io/v1alpha1`, `kind: Application`). Plan:
   ```bash
   terragrunt plan
   ```
   You should see an error roughly like `API did not recognize GroupVersionKind from manifest (CRD may not be installed)` / `no matches for kind "Application" in group "argoproj.io"`. What it teaches: the plan needs the type before the apply that would create it, a chicken-and-egg problem the Helm chart avoids. Revert to the chart and apply again:
   ```bash
   terragrunt apply
   ```

6. **Write "Where Terraform stops" and commit.** Add a short `README.md` section: the ownership table above, the rule "nothing is owned by both", and the bootstrap order. Then:
   ```bash
   cd ~/k8s-lab && git add . && git commit -m "feat: lab-iac add-ons, argo cd bootstrap"
   ```

:::details Stuck? Reference solution (write yours first)
```hcl iac/modules/cluster-addons/main.tf
terraform {
  required_version = ">= 1.6"
  required_providers {
    helm = {
      source  = "hashicorp/helm"
      version = "~> 3.0"
    }
  }
}

variable "kubeconfig_path" {
  type = string
}

variable "argocd_chart_version" {
  type = string
}

variable "argocd_apps_chart_version" {
  type = string
}

variable "podinfo_chart_version" {
  type = string
}

# This module only ever runs as a Terragrunt unit (a root module),
# so it may configure its own provider.
provider "helm" {
  kubernetes = {
    config_path = var.kubeconfig_path
  }
}

resource "helm_release" "argocd" {
  name             = "argocd"
  namespace        = "argocd"
  create_namespace = true
  repository       = "https://argoproj.github.io/argo-helm"
  chart            = "argo-cd"
  version          = var.argocd_chart_version
}

resource "helm_release" "root_apps" {
  name       = "root-apps"
  namespace  = "argocd"
  repository = "https://argoproj.github.io/argo-helm"
  chart      = "argocd-apps"
  version    = var.argocd_apps_chart_version
  values = [yamlencode({
    applications = {
      podinfo = {
        namespace = "argocd"
        project   = "default"
        source = {
          repoURL        = "https://stefanprodan.github.io/podinfo"
          chart          = "podinfo"
          targetRevision = var.podinfo_chart_version
        }
        destination = {
          server    = "https://kubernetes.default.svc"
          namespace = "podinfo"
        }
        syncPolicy = {
          automated   = { prune = true, selfHeal = true }
          syncOptions = ["CreateNamespace=true"]
        }
      }
    }
  })]
  depends_on = [helm_release.argocd]
}
```
```hcl iac/live/lab-iac/addons/terragrunt.hcl
include "root" {
  path = find_in_parent_folders("root.hcl")
}

terraform {
  source = "${get_repo_root()}/iac/modules/cluster-addons"
}

dependency "vms" {
  config_path = "../vms"
  mock_outputs = {
    kubeconfig_path = "/nonexistent/lab-iac.yaml"
  }
  mock_outputs_allowed_terraform_commands = ["validate", "plan"]
}

inputs = {
  kubeconfig_path           = dependency.vms.outputs.kubeconfig_path
  argocd_chart_version      = "10.20.12" # pin what helm search repo argo/argo-cd shows
  argocd_apps_chart_version = "2.0.10"   # pin what helm search repo argo/argocd-apps shows
  podinfo_chart_version     = "6.17.0"
}
```
The chart versions above are examples; use the ones `helm search repo` showed you. On a fresh lab-iac, a `run --all -- plan` may fail in the add-ons unit, because its provider has only the mock path and no cluster to talk to yet. That's normal for a unit whose provider depends on something an earlier unit creates; `run --all -- apply` applies the units in order, so the cluster exists by the time add-ons runs. For a private repo like k8s-lab, the root Application would also need the repository credential from weeks 27 and 29, delivered as a SealedSecret or a SOPS-encrypted Secret, never as a Terraform variable in git.
:::

### Check yourself

:::details Which objects on lab-iac does Terraform own, and which does Argo CD own?
Terraform owns the network, VMs, K3s (through cloud-init), the Argo CD install and the first Application. Argo CD owns everything that Application syncs, such as podinfo's namespace and Deployment.
:::

:::details Why does `kubernetes_manifest` fail on a fresh cluster when a Helm release doesn't?
`kubernetes_manifest` looks up the object's type at plan time, and the Application CRD doesn't exist until Argo CD is installed. A Helm release only needs it at apply time, after the Argo CD release.
:::

:::details Why may this module configure its own provider when the week 32 module may not?
It only ever runs as a root module under Terragrunt. The rule is for reusable child modules, whose callers must choose where they build.
:::

:::details You deleted podinfo's Deployment. Why did Terraform's plan stay empty?
Terraform doesn't own it and has nothing about it in state. Argo CD owns it and restored it.
:::

Docs: tfhelmrel argocharts boot appset tfmodprov

## Day 4: The full lifecycle: destroy, rebuild, drift
Goal: Build and destroy lab-iac with single commands, make the second plan empty, and see how Terraform reacts when someone changes a VM by hand.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (20 min)

#### The problem: "it worked once" isn't the same as "it's code"
Over three days you applied three units one at a time, fixing things as you went. Some of those fixes may live only in your head or in a `.terragrunt-cache`. The real test of infrastructure as code is to throw everything away and get it back with one command, then check that nothing wants to change.

#### A recipe you can cook blindfolded
A recipe is only finished when someone can follow it and get the same dish, twice in a row. Destroy-and-rebuild is cooking it again from the card. The second plan is tasting it: if the recipe says "salt" and every tasting wants "more salt", the recipe is wrong. Where it breaks: a dish is a little different every time. Infrastructure shouldn't be: the second plan after an apply should be exactly empty.

#### Destroy goes backwards

```text run --all order on lab-iac
apply:    network ──▶ vms ──▶ addons
destroy:  addons  ──▶ vms ──▶ network      (reverse: nothing is deleted while something still uses it)
```

The base image belongs to the network unit, so a full destroy deletes it and the next apply downloads it again (several minutes). If you rebuild often, a separate `image` unit that you don't destroy would keep it. Leave that as an idea for later.

#### Idempotent: the second plan is empty
**Idempotent** means doing it again changes nothing. After `run --all -- apply`, a `run --all -- plan` should say `No changes` for every unit. If a unit shows the same change every time, read the plan and find the attribute:
- a real bug in your code (you set a value the system then changes, such as a name it normalises), or
- a provider quirk (the provider reads back a value in a different form than you wrote).

For a quirk, `lifecycle { ignore_changes = [that_attribute] }` with a comment naming the cause is the usual fix. Never add `ignore_changes` without knowing why; it hides real drift too.

#### Drift on VMs
On Day 4 of week 32 drift was a label. On VMs it looks like a stopped domain (`virsh destroy`), a hand-edited XML (`virsh edit`), or a deleted disk. The next plan either proposes to put the declared state back, or can't see the change at all, because the provider only compares the attributes it knows about. Today you find out which, for your provider version.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Idempotent | Running it again changes nothing |
| Reverse dependency order | Destroy the things that use others first |
| Provider quirk | A difference the provider reports that isn't a real change |
| `virsh destroy` | Hard power-off of a VM (does not delete it) |

### Do
1. **Destroy and rebuild, timing both.**
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac
   time terragrunt run --all -- destroy          # y
   virsh -c qemu:///system list --all; virsh -c qemu:///system net-list --all
   ```
   You should see the units destroyed in the order addons, vms, network; then no `iac-*` VMs and no `lab-iac` network in the lists. Then:
   ```bash
   time terragrunt run --all -- apply            # y
   terragrunt run --all -- plan
   kubectl --kubeconfig ~/.kube/lab-iac.yaml -n argocd get applications
   ```
   The apply runs network, vms, addons, with the image download and the K3s wait as the slow parts (often 10 to 20 minutes in total). The plan should say `No changes` three times, and podinfo should be `Synced` and `Healthy` again. Write both times in `notes/week-34.md`.

2. **Fix anything that wasn't clean.** Typical problems: a unit that shows a change on the second plan, an SSH host key prompt (the script uses `StrictHostKeyChecking=no` to avoid it), a script that timed out because the image download made the first boot slow. Fix one at a time, apply, plan again, and commit each fix with a message that says what was wrong, such as `fix(k3s-vms): wait longer for first boot`.

3. **Make drift: pull the plug on the agent.**
   ```bash
   virsh -c qemu:///system destroy iac-w1        # hard power-off, the VM still exists
   cd ~/k8s-lab/iac/live/lab-iac/vms && terragrunt plan
   ```
   With `running = true` in your domain, the plan probably shows `~ update in-place` with `running = false -> true`; apply it and the VM starts. If the plan says `No changes`, your provider version doesn't track the power state: start it by hand and note that gap in your notes:
   ```bash
   virsh -c qemu:///system start iac-w1
   ```
   Either way, the node shows `NotReady` for a minute, then `Ready`:
   ```bash
   kubectl --kubeconfig ~/.kube/lab-iac.yaml get nodes
   ```

4. **List what each unit owns, and back up the state.**
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac
   terragrunt run --all -- state list
   kubectl --context lab-k3s -n tfstate get secret | grep lab-iac
   mkdir -p ~/dr-backup
   kubectl --context lab-k3s -n tfstate get secret -o yaml > ~/dr-backup/tfstate-$(date +%F).yaml
   ```
   You should see each unit's addresses (the network and base volume; the disks, seeds, domains, token and kubeconfig; the two Helm releases), and three Secrets `tfstate-default-lab-iac-network`, `-vms` and `-addons`.

5. **Break it: delete the agent's disk behind Terraform's back.**
   ```bash
   virsh -c qemu:///system destroy iac-w1
   virsh -c qemu:///system vol-delete --pool default iac-w1.qcow2
   cd ~/k8s-lab/iac/live/lab-iac && terragrunt run --all -- plan
   ```
   The refresh finds the disk gone, so the vms unit plans to create `libvirt_volume.disk["iac-w1"]` again, and possibly to replace the domain that uses it. Apply:
   ```bash
   terragrunt run --all -- apply
   ```
   The agent boots from a blank overlay, so cloud-init runs again and reinstalls K3s.

   Check whether it rejoined:
   ```bash
   kubectl --kubeconfig ~/.kube/lab-iac.yaml get nodes
   ```
   It may stay `NotReady`, or the agent's log may say `Node password rejected`: K3s remembers a password per node name, and the rebuilt agent has a new one. Fix it by deleting the old node object, which lets K3s forget the old password, then restarting the agent:
   ```bash
   kubectl --kubeconfig ~/.kube/lab-iac.yaml delete node iac-w1
   ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null lab@192.168.150.21 'sudo systemctl restart k3s-agent'
   ```
   Record in your notes what the plan proposed and what you had to do by hand. What it teaches: Terraform can rebuild the VM, but the cluster's own memory of that node lives outside Terraform.

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add . && git commit -m "fix: lab-iac idempotent rebuild"
   ```

### Check yourself

:::details How long does a full lab-iac rebuild take, and which unit takes longest?
Your own numbers; typically the vms unit, because it waits for first boot and K3s, plus the network unit when it downloads the base image.
:::

:::details Did every unit plan clean after a rebuild? If you added an `ignore_changes`, what's the reason?
It should be `No changes` everywhere. Any `ignore_changes` needs a comment naming the provider quirk or the other owner that causes it.
:::

:::details What did Terraform do about the stopped VM and the deleted disk?
The stopped VM: started it again if your provider tracks `running`, otherwise nothing. The deleted disk: planned to create it again (and maybe replace the domain), and the node then reinstalled K3s from cloud-init.
:::

:::details Why does destroy run add-ons first and the network last?
Reverse dependency order: add-ons live on the VMs and the VMs sit on the network, so nothing is removed while something still uses it.
:::

Docs: tgrun tfdestroy tflifecycle tfplan

## Day 5: Checks in pre-commit and CI
Goal: Stop broken Terraform and Terragrunt code before it merges, with `fmt`, `validate` and `tflint` in pre-commit and CI, and a `plan` before every push.

:::note
**Outside reading needed today: the releases pages of the three GitHub Actions in step 4** (`actions/checkout`, `hashicorp/setup-terraform`, `terraform-linters/setup-tflint`; each repo's "Releases" list on GitHub, about 5 minutes). Why: the workflow pins each action to a major version (`@v4` and so on), and the numbers on this page may no longer be current. Use the newest major version each page shows.
:::

### Learn (20 min)

#### The problem: mistakes you'd rather catch in 3 seconds than 15 minutes
A typo in a module shows up when `terragrunt apply` fails halfway through a rebuild. A missing version constraint shows up months later when a provider upgrade breaks everything. You want a quick, automatic check that runs before code is committed or merged, so most mistakes never reach a real plan.

#### Spell-check, then a proofreader
Think of writing a letter. A spell-checker runs as you type and needs nothing but the text. A proofreader who checks the facts needs access to the real records. For Terraform:
- **Static checks** are the spell-checker. They read only the code and need no cluster: formatting, syntax, and lint rules.
- **Plan** is the proofreader. It needs the real backend and the real providers: lab-k3s for state, libvirt on your host, the lab-iac API.

Where it breaks: a proofreader can work anywhere you send the letter. A plan can only run where it can reach those systems, which here means your Rocky host.

#### The four static checks

| Check | What it catches |
|---|---|
| `terraform fmt -check -recursive` | Spacing and alignment that isn't canonical |
| `terragrunt hcl fmt --check` | The same, for `terragrunt.hcl`, `root.hcl` and friends |
| `terraform validate` | Syntax errors, unknown arguments, wrong types (run `init -backend=false` first) |
| `tflint` | Things `validate` allows but are still wrong: unused variables, missing version constraints, deprecated syntax |

**TFLint** is a linter: a program that reads code and flags likely mistakes by rule. Its config file `.tflint.hcl` turns on a rule set; the `terraform` plugin with `preset = "recommended"` covers the general rules.

#### Where each check runs

```text Where checks run
on every commit (pre-commit)   ci/iac-check.sh: fmt, hcl fmt, validate, tflint
on every push (pre-push)       terragrunt run --all -- plan for lab-iac   (needs lab-k3s, libvirt)
on every pull request (CI)     ci/iac-check.sh again, on GitHub's runner  (no cluster needed)
```

GitHub's runners can't reach your lab, so `plan` runs locally in a pre-push hook. In a company, the same plan job runs on a runner inside the network and often posts the plan on the pull request. As in week 29, the logic lives in **one script**, `ci/iac-check.sh`, called by both pre-commit and CI, so they can't drift apart.

One detail: `validate` in a module folder creates a `.terraform.lock.hcl` there. Reusable modules don't commit lock files; the root configurations that use them pin providers. So those module lock files go in `.gitignore`.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Static check | A check that reads only code, no real systems |
| Linter / TFLint | A rule-based checker for likely mistakes |
| pre-commit / pre-push hook | Checks git runs before a commit / before a push |
| `init -backend=false` | Download providers without touching any state |
| CI | Checks that run automatically on every pull request |

### Do
1. **Install TFLint and configure it.**
   ```bash
   sudo dnf install -y unzip
   TFLINT_VERSION=$(curl -s https://api.github.com/repos/terraform-linters/tflint/releases/latest | jq -r .tag_name)
   echo "$TFLINT_VERSION"
   mkdir -p ~/tflint-download
   curl -sSLo ~/tflint-download/tflint.zip https://github.com/terraform-linters/tflint/releases/download/${TFLINT_VERSION}/tflint_linux_amd64.zip
   unzip -o ~/tflint-download/tflint.zip -d ~/.local/bin && tflint --version
   ```
   You should see something like `TFLint version 0.5x.y`. Then create the config at the top of the repo and ignore module lock files:
   ```hcl .tflint.hcl
   plugin "terraform" {
     enabled = true
     preset  = "recommended"
   }
   ```
   ```bash
   cd ~/k8s-lab && echo 'iac/modules/*/.terraform.lock.hcl' >> .gitignore
   ```

2. **Write `ci/iac-check.sh` and run it.** It runs the four checks, keeps going after a failure so you see everything, and exits non-zero if anything failed. Reference at the end of the day. Then:
   ```bash
   chmod +x ci/iac-check.sh && ci/iac-check.sh
   ```
   You should see four `==` headings. Expect a few findings the first time: `fmt` prints a diff of a file to reformat, and TFLint prints warnings such as `Warning: variable "pool" is declared but not used (terraform_unused_declarations)` with the file and line. Fix the formatting with these two commands, fix the lint warnings by hand, and run the script again until it exits quietly:
   ```bash
   terraform fmt -recursive iac
   (cd iac/live && terragrunt hcl fmt)
   ci/iac-check.sh; echo $?
   ```
   The last line printing `0` means every check passed.

3. **Add two local hooks.** Add them to the `local` repo entry you created in week 29 in `.pre-commit-config.yaml`, not as a second `local` entry:
   ```yaml .pre-commit-config.yaml
     - repo: local
       hooks:
         - id: iac-check
           name: terraform fmt, validate and tflint
           entry: ci/iac-check.sh
           language: system            # run the command as-is from your PATH
           pass_filenames: false       # the script finds its own files
           files: ^(iac/|\.tflint\.hcl$)   # only when these change
         - id: iac-plan
           name: terragrunt plan for lab-iac
           entry: bash -c 'cd iac/live/lab-iac && terragrunt run --all --non-interactive -- plan -lock-timeout=60s'
           language: system
           pass_filenames: false
           files: ^iac/
           stages: [pre-push]          # before git push, not before every commit
   ```
   ```bash
   pre-commit install && pre-commit install --hook-type pre-push
   pre-commit run iac-check --all-files
   ```
   You should see `terraform fmt, validate and tflint......Passed`. The pre-push hook fails the push only if a unit *can't* plan, not when a plan has changes.

4. **Add the CI workflow.** Write `.github/workflows/iac.yaml` that runs `ci/iac-check.sh` on pull requests touching `iac/`, with Terraform, TFLint and Terragrunt installed. Use the reference below, set `TG_VERSION` to the exact version `terragrunt --version` prints, and check each `uses:` line against today's reading. Then:
   ```bash
   cd ~/k8s-lab && git add . && git commit -m "feat: terraform checks in pre-commit and ci"
   git push -u origin phase-08/week-34-lab-iac
   gh pr create --fill --base main --draft && gh pr checks --watch
   ```
   You should see the `iac / check` job go from pending to `pass`. If it fails, this shows the failing step's log:
   ```bash
   gh run view --log-failed
   ```

5. **Break it three times.** Add `variable "unused" {}` to one module, and remove the `version` line from a provider in another module's `required_providers`. Commit: the `iac-check` hook fails, and TFLint names both, roughly `terraform_unused_declarations` and `terraform_required_providers` (`Missing version constraint for provider ...`). Then misindent a line in a `terragrunt.hcl` and see `hcl fmt --check` fail. What it teaches: `validate` accepts all three; only the linter and formatter catch them. Fix all three and commit.

6. **Commit and push.**
   ```bash
   cd ~/k8s-lab && git add . && git commit -m "fix: tflint findings" && git push
   ```

:::details Stuck? Reference solution (write yours first)
```bash ci/iac-check.sh
#!/bin/bash
# Static checks for iac/: formatting, validation and lint. Needs no cluster.
set -uo pipefail
ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"
fail=0

echo "== terraform fmt"
terraform fmt -check -recursive -diff iac || fail=1

echo "== terragrunt hcl fmt"
(cd iac/live && terragrunt hcl fmt --check) || fail=1

echo "== terraform validate"
for d in iac/modules/*/; do
  if ! (cd "$d" && terraform init -backend=false -input=false >/dev/null && terraform validate -no-color); then
    echo "validate failed: $d"; fail=1
  fi
done

echo "== tflint"
tflint --init --config "$ROOT/.tflint.hcl" >/dev/null
(cd iac/modules && tflint --recursive --config "$ROOT/.tflint.hcl") || fail=1

exit $fail
```
```yaml .github/workflows/iac.yaml
name: iac
on:
  pull_request:
    branches: [main]
    paths: ['iac/**', 'ci/iac-check.sh', '.tflint.hcl']
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    env:
      TG_VERSION: vX.Y.Z # REPLACE with the exact release terragrunt --version shows on your host
    steps:
      - uses: actions/checkout@v4
      - uses: hashicorp/setup-terraform@v4
      - uses: terraform-linters/setup-tflint@v6
      - name: Install Terragrunt
        run: |
          curl -sSLo terragrunt https://github.com/gruntwork-io/terragrunt/releases/download/${TG_VERSION}/terragrunt_linux_amd64
          sudo install -m 0755 terragrunt /usr/local/bin/terragrunt
      - name: Static checks
        run: ci/iac-check.sh
```
The setup actions accept a version input (`terraform_version`, `tflint_version`) if you want CI to match your host exactly. The pre-push plan reads state from lab-k3s and talks to libvirt and lab-iac, so it only works on the Rocky host.
:::

### Check yourself

:::details Which checks run in CI, which run only on your host, and why the split?
`fmt`, `hcl fmt`, `validate` and `tflint` run in both, because they need only the code. `plan` runs only on your host, because it needs lab-k3s, libvirt and lab-iac, which GitHub's runners can't reach.
:::

:::details What did TFLint find that `terraform validate` didn't?
Things that are valid but wrong: unused variables, missing provider version constraints, and similar rule findings.
:::

:::details Why don't reusable modules commit a lock file?
The root configuration that uses a module decides and locks the exact provider versions. A lock file in the module folder would be ignored by callers anyway.
:::

:::details Why is the check logic in one script and not written twice?
So pre-commit and CI always run the same checks; two copies would drift apart.
:::

Docs: tflint tflintrules precommit precommitstages setuptf ghactions

## Day 6 (weekend): Phase 8 gate: rebuild from a clean clone, and tag
Goal: Pass the phase 8 gate by rebuilding lab-iac from a fresh clone with one command, write up the result, and tag `phase-08-complete`. Allow about 3 hours.

:::note
**Outside reading needed today: none.** Everything you need is on this page and in your own repo.
:::

### Learn (10 min)

#### The gate
**The gate, word for word:** Destroy lab-iac completely, then rebuild it from a fresh clone of k8s-lab with one `terragrunt run --all -- apply`: the libvirt network, the VMs, K3s and the Argo CD bootstrap, with every unit's state and lock on lab-k3s. A second plan shows no changes, the checks pass in CI, and the README explains where Terraform stops and GitOps takes over.

#### Why a fresh clone
Your working copy is a messy kitchen: files you never committed, a `.terragrunt-cache` with old downloads, a tweak you made at midnight. Any of those can make a rebuild work for you and fail for anyone else. A fresh clone is a **clean kitchen with only the recipe book** (the repo). If the meal still comes out right, the recipe is complete. Where it breaks: a clean kitchen still needs ingredients from the shop. Some inputs legitimately come from outside git, and the README must name them.

The only inputs from outside git:

| Input | Where it lives | Why not in git |
|---|---|---|
| Your SSH key pair | `~/.ssh/id_ed25519` and `.pub` | The private key is a secret; the public key path is read by `file()` in the vms unit |
| Your kubeconfig for lab-k3s | `~/.kube/config`, context `lab-k3s` | Holds cluster credentials |
| The state Secrets | `tfstate` namespace on lab-k3s | State holds secrets and must be shared and locked |
| The host setup | `libvirt` group, `default` pool, free memory | Host configuration from Day 1 |

#### What "passing" looks like
One `terragrunt run --all -- apply` from the clone, then a `run --all -- plan` with `No changes` three times, two `Ready` nodes, podinfo `Synced` and `Healthy`, CI green on the merged pull request, and a README that someone else could follow.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Gate | The test that proves a phase is done |
| Clean clone | A fresh `git clone` with nothing but committed files |
| External input | Something the build needs that is deliberately not in git |
| Milestone tag | A git tag that marks a finished phase, here `phase-08-complete` |

### Do
1. **Merge the week's branch first**, so the clone has everything:
   ```bash
   cd ~/k8s-lab && git status          # anything untracked under iac/ or ci/? commit it now
   git push -u origin phase-08/week-34-lab-iac
   gh pr ready && gh pr checks --watch && gh pr merge --merge
   git switch main && git pull
   ```
   `gh pr ready` takes the pull request out of draft. You should see the checks pass and `Merged pull request #NN`.

2. **Break it first: a missing external input.** Move your public key aside and plan the VMs unit:
   ```bash
   mv ~/.ssh/id_ed25519.pub ~/.ssh/id_ed25519.pub.away
   cd ~/k8s-lab/iac/live/lab-iac/vms && terragrunt plan
   mv ~/.ssh/id_ed25519.pub.away ~/.ssh/id_ed25519.pub
   ```
   You should see an error from `file()` while Terragrunt parses `terragrunt.hcl`, roughly `Invalid value for "path" parameter: no file exists at "/home/you/.ssh/id_ed25519.pub"`. What it teaches: this input lives outside git, so the README must say the rebuild needs it.

3. **Destroy, then rebuild from a clean clone, timing the apply.**
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac && terragrunt run --all -- destroy      # y
   rm -rf ~/k8s-lab-gate && git clone git@github.com:$(gh api user -q .login)/k8s-lab.git ~/k8s-lab-gate
   cd ~/k8s-lab-gate/iac/live/lab-iac
   time terragrunt run --all -- apply                                    # y
   terragrunt run --all -- plan
   kubectl --kubeconfig ~/.kube/lab-iac.yaml get nodes
   kubectl --kubeconfig ~/.kube/lab-iac.yaml -n argocd get applications
   ```
   You should see the three units apply in order, `No changes` three times, `iac-cp1` and `iac-w1` `Ready`, and podinfo `Synced` and `Healthy`. Write down the `real` time. The clone uses the *same* state Secrets on lab-k3s as your working copy: state is shared, which is the whole point of week 32, Day 2. If something fails, see "Common reasons" below, fix it in `~/k8s-lab`, push, pull in the clone and try again.

4. **Show the lock working on the real stack.** In terminal 1:
   ```bash
   cd ~/k8s-lab-gate/iac/live/lab-iac/vms && terragrunt apply
   ```
   Leave it at `Enter a value:`. In terminal 2, plan in the same folder:
   ```bash
   cd ~/k8s-lab-gate/iac/live/lab-iac/vms && terragrunt plan
   ```
   You should see `Error acquiring the state lock`, naming the Lease `lock-tfstate-default-lab-iac-vms`. Answer `no` in terminal 1.

5. **Finish the README and the notes.** Add a "lab-iac" section to `README.md` in `~/k8s-lab`: the layout of `iac/`, the rebuild command and its time, the external inputs table from today's Learn section, where state lives and how it's backed up, the checks, and "Where Terraform stops" from Day 3. Add `phase-08-complete` to the list of milestone tags. Tick the gate on the phase 8 page and write `notes/phase-08.md`: what you'd tell yourself at the start of week 31.

6. **Tag and clean up.**
   ```bash
   cd ~/k8s-lab && git add . && git commit -m "docs: lab-iac rebuild and phase 8 gate" && git push
   git tag -a phase-08-complete -m "Phase 8: lab-iac rebuilt from a clean clone with Terragrunt" && git push origin phase-08-complete
   git tag -l
   rm -rf ~/k8s-lab-gate
   ```
   You should see `phase-08-complete` in the tag list alongside your earlier milestone tags. If `main` is protected, push the README commit through a pull request first, then tag the merged commit.

7. **Decide what stays running.** lab-iac is disposable: destroy it to free memory, and rebuild it whenever you want a clean cluster.
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac && terragrunt run --all -- destroy
   ```
   Keep lab-k3s running, because it holds the Terraform state. If you shut lab-kubeadm down on Day 1, start each of its VMs again when you need it (repeat for `cp1`, `worker1`, `worker2`):
   ```bash
   virsh -c qemu:///system start cp1
   ```

:::details Common reasons the clean-clone rebuild fails
- A module or include path that only worked from your working copy: a hard-coded `~/k8s-lab` instead of `get_repo_root()`.
- A file that was never committed: the cloud-init template, the kubeconfig script, `env.hcl`. `git status` in your working copy shows untracked files.
- The script lost its executable bit: the reference calls it with `bash ...`, which doesn't need it, but check if you call it directly.
- The pre-commit hooks aren't installed in the clone (`pre-commit install`), which doesn't matter for the rebuild but does for your next commit from there.
- A second plan that isn't empty: go back to Day 4's idempotency fixes.
:::

### Check yourself

:::details How long did the rebuild from a clean clone take, end to end?
Your own number from step 3. Compare it with Day 4: if it's much longer, the image download is usually why.
:::

:::details Which inputs did the rebuild need from outside git, and where is each one kept?
Your SSH key pair in `~/.ssh`, your lab-k3s kubeconfig in `~/.kube/config`, the state Secrets in the `tfstate` namespace on lab-k3s, and the host setup (libvirt group, default pool, memory).
:::

:::details Could someone else rebuild lab-iac from your README, their own SSH key and access to lab-k3s?
That's the test of the README. If any step needed something you know but didn't write down, add it now.
:::

:::details Why did the clone's apply find the right state without any copying?
Every unit's state lives in a Secret on lab-k3s, named from the unit's path by `root.hcl`. The clone has the same paths, so it reads and locks the same Secrets.
:::

### That's the course
This was the last gate. Look at what you now have: the CKA (phases 1 to 4), Istio and KubeVirt running on your own clusters (phases 5 and 6), lab-k3s and lab-kubeadm rebuilt from git (phase 7), a third cluster you can create and destroy from code (this phase), and one repo whose README tells someone else how to do all of it. Update the README's "what's next" section from week 30 with where you want to go from here, then keep the habits: one owner per object, every change through git, and a rebuild now and then to prove the code still tells the truth.

Docs: gtag tgrun tfstatelock boot
