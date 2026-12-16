---
week: 34
phase: 8
title: Capstone: lab-iac from code
short: lab-iac capstone
cluster: lab-iac (KVM VMs), state on lab-k3s
branch: phase-08/week-34-lab-iac
summary: Build lab-iac, a disposable K3s cluster in KVM VMs, entirely from Terraform and Terragrunt. A network unit creates the libvirt network and the Rocky Linux 10 base image, a VMs unit boots the nodes with cloud-init, and an add-ons unit uses the helm provider to bootstrap Argo CD. Add `fmt`, `validate`, `tflint` and `plan` checks to pre-commit and CI, and draw the line between Terraform and GitOps.
lede: In week 8 you built VMs with shell scripts. This week you replace them with code that knows what it built. Three Terragrunt units create a network, two VMs running K3s and an Argo CD bootstrap, all with one command and all destroyable with another. You finish by rebuilding the cluster from a clean clone and tagging `iac-done`.
links: tflibvirt libvirtgh tgdep boot
---
The libvirt provider (`dmacvicar/libvirt`) was rewritten for v0.9: its schema now mirrors libvirt's XML closely, and code written for v0.8 or earlier doesn't work with it. The code on this page follows the v0.9 docs. Pin the provider version you install, keep its docs for that version open, and expect attribute names to differ from older blog posts.

### What you'll have by Sunday
- Modules `libvirt-network`, `k3s-vms` and `cluster-addons`, and units `iac/live/lab-iac/{network,vms,addons}` with state on lab-k3s.
- lab-iac (one K3s server, one agent) built and destroyed with `terragrunt run --all`, with Argo CD bootstrapped and syncing an app.
- `ci/iac-check.sh` run by pre-commit and GitHub Actions, a pre-push plan, a README section on where Terraform stops, and the tag `iac-done`.

## Day 1: The libvirt provider, the network and the base image
Goal: Prepare the host for the libvirt provider, and create the lab-iac network and the Rocky Linux 10 base image from a Terragrunt unit.

### Learn (25 min)
- The provider talks to libvirtd through a connection URI. `qemu:///system` is the system instance your week 8 VMs use; your user needs to be in the `libvirt` group to use it without sudo.
- v0.9 resources map to libvirt objects: `libvirt_network` (network XML), `libvirt_volume` (a disk in a storage pool), `libvirt_cloudinit_disk` (a cloud-init ISO built on your host) and `libvirt_domain` (the VM). Nested objects such as `ips`, `dhcp` and `devices` are attributes with `=`, not blocks.
- A `libvirt_volume` with `create = { content = { url = ... } }` downloads an image into the pool once. VM disks are copy-on-write overlays with `backing_store` pointing at it, exactly like the `qemu-img create -b` in week 8.
- Fixed addresses come from DHCP host entries in the network (MAC to IP). The VMs unit must use the same MACs, so both units read one `nodes` map from `env.hcl`.
- lab-iac gets its own network, `192.168.150.0/24`, so it can never collide with lab-kubeadm on `default` (`192.168.122.0/24`).

- **How to learn this:**
  - Anchor: The libvirt provider turns libvirt XML objects into resources: network, volume, domain. One `nodes` map feeds network and VMs.
  - Inspect or break: Run `virsh net-list --all`, `virsh net-dumpxml lab-iac` and `virsh vol-list default`.
  - Recall: Say why both units need the same `nodes` map.
  - Log: provider-version and attribute-shape mistakes.
  - Next: Day 2 boots VMs from the base image with cloud-init.
- **Tutorial (optional):** [GitHub - dmacvicar/terraform-provider-libvirt: Terraform provider to provision infrastructure with Linux's KVM using libvirt](https://github.com/dmacvicar/terraform-provider-libvirt). Go to: "Connection URIs" and "Migration from Legacy Provider (v0.8.x)". Why: it documents the v0.9 rewrite and how it differs from v0.8, which matters because most older blog posts show the old resource names. About 10 min.

### Do
1. Start the branch and add yourself to the `libvirt` group, then log out and back in so the group applies:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-08/week-34-lab-iac
   sudo usermod -aG libvirt "$USER"
   ```
   Then check access without sudo, make sure a `default` storage pool exists, and check there's enough free memory for two 4 GiB VMs (shut lab-kubeadm down with `virsh shutdown` if you need the room):
   ```bash
   id -nG | grep -qw libvirt && echo "in libvirt group"
   virsh -c qemu:///system list --all
   virsh -c qemu:///system pool-info default || {
     virsh -c qemu:///system pool-define-as default dir --target /var/lib/libvirt/images
     virsh -c qemu:///system pool-start default
     virsh -c qemu:///system pool-autostart default; }
   free -g
   ```
2. Add the lab-iac environment and a shared libvirt provider include:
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
3. Write `iac/modules/libvirt-network` (a `libvirt_network` in NAT mode with a DHCP range and one host entry per node, and the base image volume) and its unit `iac/live/lab-iac/network/terragrunt.hcl`, which includes `root.hcl` and the libvirt include and passes `network`, `nodes` and the image URL as inputs. The image is the one from week 8: `https://dl.rockylinux.org/pub/rocky/10/images/x86_64/Rocky-10-GenericCloud-Base.latest.x86_64.qcow2`.
4. Apply it and look at the result with virsh:
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac/network
   terragrunt apply
   grep -A3 'dmacvicar/libvirt' $(find .terragrunt-cache -name .terraform.lock.hcl | head -1)
   virsh -c qemu:///system net-list --all
   virsh -c qemu:///system net-dumpxml lab-iac
   virsh -c qemu:///system vol-list default | grep rocky
   ```
   Note the provider version in the lock file and pin it in the module (`version = "~> 0.9.0"` or an exact version).
5. Break it on purpose: change the network's `cidr` in `env.hcl` to `192.168.122.0/24` and plan, then apply the network unit; read libvirt's error about the address range already being in use. Put `192.168.150.0/24` back and apply.
6. Commit: `cd ~/k8s-lab && git add iac && git commit -m "feat: lab-iac network and base image with the libvirt provider"`.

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
State goes to the Secret `tfstate-default-lab-iac-network` on lab-k3s through `root.hcl`. The first apply takes a while because the provider downloads the image into the pool. To save bandwidth, `url` also accepts a local path such as your week 8 `rocky10-base.qcow2`.
:::

### Check yourself
- Why does the VMs unit need the same `nodes` map as the network unit?
- What's the difference between the base volume and a VM's disk?
- What changed in the libvirt provider at v0.9, and how did you pin the version?

Docs: tflibvirt libvirtgh libvirtnet rockyimg tgincludes

## Day 2: VMs with cloud-init and K3s
Goal: Boot two Rocky Linux 10 VMs from the base image with cloud-init, install K3s on them, and get a kubeconfig for lab-iac out of Terraform.

### Learn (25 min)
- Each node gets three things: a qcow2 overlay disk, a cloud-init ISO built from a template (`templatefile()`) and a domain with a fixed MAC on the lab-iac network. cloud-init creates the `lab` user with your key and installs K3s: the server first, the agent joining it with a shared token from `random_password`.
- `memory` on a domain is in libvirt's default unit (KiB) unless you set `memory_unit = "MiB"`. The provider passes values straight into the XML, so a missing unit gives you a 4 MiB VM, not 4 GiB. `cpu = { mode = "host-passthrough" }` matters because Rocky Linux 10 needs x86-64-v3, as in week 8.
- Terraform can't log into a VM by itself. A `terraform_data` resource with a `local-exec` provisioner runs a script on your host after the VMs exist: wait for K3s, copy its kubeconfig, rewrite the server address. Provisioners are a last resort; here they bridge to the next unit.
- lab-iac's K3s server is installed with `--cluster-cidr 10.52.0.0/16 --service-cidr 10.53.0.0/16`, because K3s's defaults (`10.42.0.0/16` and `10.43.0.0/16`) are what lab-k3s already uses. Different pod and Service ranges keep the clusters distinct if you ever route between them.
- The token and the kubeconfig end up in state. That's acceptable for a disposable lab whose state sits in an access-controlled namespace; write it down as a known trade-off.

- **How to learn this:**
  - Anchor: A node is a disk overlay, a cloud-init ISO and a domain. cloud-init installs K3s; a provisioner fetches the kubeconfig.
  - Inspect or break: Run `virsh dumpxml iac-cp1`, `cloud-init status --long` over ssh and `kubectl --kubeconfig ~/.kube/lab-iac.yaml get nodes`.
  - Recall: Explain `memory_unit` and why the kubeconfig comes from a provisioner.
  - Log: each unit mistake and its symptom.
  - Next: Day 3 installs Argo CD and hands apps over.

### Do
1. Write `iac/modules/k3s-vms`: `versions.tf` (libvirt and random), `variables.tf`, the cloud-init template, the kubeconfig script, `main.tf` and `outputs.tf`. Use the reference solution if you get stuck on the v0.9 domain schema.
2. Add the unit with a dependency on the network unit:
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
     nodes            = include.root.locals.env_vars.locals.nodes
     domain           = include.root.locals.env_vars.locals.network.domain
     ssh_public_key   = trimspace(file("${get_env("HOME")}/.ssh/id_ed25519.pub"))
     kubeconfig_path  = "${get_env("HOME")}/.kube/lab-iac.yaml"
   }
   ```
3. Apply and watch the nodes come up:
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac/vms
   terragrunt apply                     # the script waits for K3s, a few minutes
   virsh -c qemu:///system list
   virsh -c qemu:///system net-dhcp-leases lab-iac
   ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null lab@192.168.150.11 'cloud-init status --long; sudo k3s kubectl get nodes'
   kubectl --kubeconfig ~/.kube/lab-iac.yaml get nodes -o wide
   ```
4. Look at the XML the provider generated and match it to your HCL: `virsh -c qemu:///system dumpxml iac-cp1 | less` (find `memory`, `cpu mode`, the two disks and the MAC address).
5. Break it on purpose: change `iac-w1`'s MAC in `env.hcl` and apply only the VMs unit (`terragrunt apply` in `vms/`). Check `virsh net-dhcp-leases lab-iac`: the agent got an address from the DHCP range instead of `192.168.150.21`, and K3s on it was told the wrong `--node-ip`. Put the MAC back and run `terragrunt run --all -- apply` from `lab-iac/`, so both units see the shared change.
6. Commit: `cd ~/k8s-lab && git add iac && git commit -m "feat: lab-iac VMs with cloud-init and K3s"`.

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
`variables.tf` declares `network_name`, `pool`, `base_volume_path`, `nodes` (the same object type as the network module), `domain`, `ssh_public_key`, `kubeconfig_path`, `k3s_channel` (default `"stable"`) and `disk_gib` (default `20`, larger than the image's virtual size). `versions.tf` requires `dmacvicar/libvirt` (pinned as on Day 1) and `hashicorp/random`. If cloud-init seems to do nothing, `virsh console iac-cp1` (the serial console above) and `sudo cloud-init status --long` in the VM are the places to look.
:::

### Check yourself
- What would `memory = 4096` without `memory_unit` have given you, and why?
- Which value connects the agent to the server, and where else is it stored?
- Why does the kubeconfig come from a provisioner rather than a resource, and what's the cost of that?

Docs: tflibvirt libvirtdom cloudinitex k3sconfig tftemplate tfdatares

## Day 3: Cluster add-ons and the GitOps handoff
Goal: Bootstrap Argo CD on lab-iac with the helm provider and hand the apps to it, and decide where Terraform's job ends.

### Learn (25 min)
- Terraform is good at things with a lifecycle of create, change rarely, destroy: networks, VMs, clusters, and the bootstrap a cluster needs before anything else can run. GitOps is good at things that change daily and must match git continuously: apps and their configuration.
- The handoff on lab-iac: Terraform installs Argo CD with `helm_release`, then one more release of the `argocd-apps` chart creates the first Application. From then on Argo CD syncs apps from their sources, and Terraform never touches them. Week 27's app of apps works the same way.
- Why a chart for the Application and not `kubernetes_manifest`: `kubernetes_manifest` needs the cluster and the Application CRD to exist at plan time, which is never true on a fresh cluster. A Helm release only needs them at apply time, after Argo CD is installed.
- The add-ons module configures its helm provider itself, from the kubeconfig path the VMs unit outputs. That's acceptable because Terragrunt runs it as a root module, never as a child module. A reusable child module would leave provider configuration to its caller.
- The ownership boundary, which you will copy into the README:

  | Layer | Owner | Changes when |
  |---|---|---|
  | libvirt network, base image, VMs, cloud-init | Terraform (Terragrunt units `network`, `vms`) | you resize or rebuild the lab |
  | K3s install and the kubeconfig | cloud-init, via the `vms` unit | you change the K3s channel or flags |
  | Argo CD install and its first Application | Terraform (`addons` unit, two `helm_release`s) | you upgrade Argo CD or change the bootstrap |
  | Everything the Application syncs | Argo CD, from git | any pull request |
  | State of every unit | Secrets in the `tfstate` namespace on lab-k3s | every apply |

  Rule: no object has two owners. If Terraform would have to change something Argo CD syncs, move that object to git; if git would have to create something Argo CD needs to start, move it to Terraform.
- The bootstrap order from bare host to GitOps reconciling apps, with the unit that does each step:
  1. Host ready: `libvirt` group, `default` pool, free memory, SSH key, and your `lab-k3s` context (holds the state).
  2. `network` unit: libvirt network, DHCP reservations and the base image.
  3. `vms` unit: overlays, cloud-init ISOs and domains; K3s starts; the script writes `~/.kube/lab-iac.yaml`.
  4. `addons` unit: Argo CD chart, then the `argocd-apps` chart that creates the first Application.
  5. Argo CD syncs apps from git. From here, only pull requests change what runs.
  6. Rebuild or hand-off: to change infrastructure, edit `iac/` and run `terragrunt run --all -- apply`; to change an app, edit git; to start clean, `terragrunt run --all -- destroy` then `apply` again.

- **How to learn this:**
  - Anchor: Terraform builds what must exist before apps run; Argo CD owns everything it syncs. Nothing has two owners.
  - Inspect or break: Run `kubectl -n argocd get applications`, `argocd app diff` and `terragrunt plan`; delete a managed app object and see who restores it.
  - Recall: Fill in the ownership table without notes.
  - Log: any object you found with two owners.
  - Next: Day 4 destroys and rebuilds the whole stack.
- **Tutorial (optional):** [Cluster Bootstrapping](https://argo-cd.readthedocs.io/en/stable/operator-manual/cluster-bootstrapping/). Go to: "App Of Apps Pattern (Alternative)" and "Helm Example". Why: it shows a root Application created from a Helm chart, the same idea as the day's `argocd-apps` handoff. About 10 min.

### Do
1. Find the current chart versions and pin them:
   ```bash
   helm repo add argo https://argoproj.github.io/argo-helm && helm repo update
   helm search repo argo/argo-cd --versions | head -3
   helm search repo argo/argocd-apps --versions | head -3
   ```
2. Write `iac/modules/cluster-addons` (a helm provider from `var.kubeconfig_path`, an `argo-cd` release, and an `argocd-apps` release that creates an Application for podinfo from its public chart, with automated sync) and the unit `iac/live/lab-iac/addons/terragrunt.hcl` with a dependency on `../vms` for `kubeconfig_path`.
3. Apply it, then watch Argo CD take over:
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac/addons
   terragrunt apply
   export KUBECONFIG=~/.kube/lab-iac.yaml
   kubectl -n argocd get pods
   kubectl -n argocd get applications
   kubectl -n podinfo get deploy,pods
   unset KUBECONFIG
   ```
4. Prove who owns what: delete the podinfo Deployment on lab-iac and watch Argo CD bring it back, while `terragrunt plan` in `addons/` shows no changes. Then change the podinfo `targetRevision` in the add-ons inputs and apply: Terraform updates the Application, and Argo CD rolls out the new version.
5. Break it on purpose: add the kubernetes provider to the module and replace the `argocd-apps` release with a `kubernetes_manifest` for the same Application. Destroy the add-ons unit first (`terragrunt destroy`), then `terragrunt plan`, and read the error about the missing `Application` kind. Revert to the chart and apply again.
6. Write a short section in `README.md`, "Where Terraform stops": Terraform owns the network, VMs, K3s and the Argo CD bootstrap; Argo CD owns everything it syncs; nothing is owned by both. Commit: `cd ~/k8s-lab && git add . && git commit -m "feat: lab-iac add-ons, argo cd bootstrap"`.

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
On a fresh lab-iac, a `run --all -- plan` may fail in the add-ons unit, because its provider has no cluster to talk to yet (only the mock path). That's normal for a unit whose provider depends on something an earlier unit creates; `run --all -- apply` applies the units in order, so the cluster exists when add-ons runs. For a private repo like k8s-lab, the root Application would also need the repository credential from week 30, delivered as a SealedSecret or a SOPS-encrypted Secret, never as a Terraform variable in git.
:::

### Check yourself
- Which objects on lab-iac does Terraform own, and which does Argo CD own?
- Why does `kubernetes_manifest` fail on a fresh cluster when a Helm release doesn't?
- Why may this module configure its own provider when the week 32 module may not?

Docs: tfhelmrel argocharts boot appset tfmodprov

## Day 4: The full lifecycle: destroy, rebuild, drift
Goal: Build and destroy lab-iac with single commands, make the second plan empty, and see how Terraform reacts when someone changes a VM by hand.

### Learn (20 min)
- `terragrunt run --all -- destroy` from `lab-iac/` runs the units in reverse order: add-ons, VMs, network. The base image is destroyed with the network unit; if you rebuild often, consider a separate unit for the image so it survives.
- **Idempotent** means a second `plan` straight after an `apply` shows no changes. If a unit keeps showing the same change, find the attribute in the plan: it's either a real bug in your code or a provider quirk. For quirks, `lifecycle { ignore_changes = [...] }` with a comment that names the cause is the usual fix.
- Drift on VMs looks like a stopped domain, a hand-edited XML or a deleted disk. The next plan tries to put the declared state back, or tells you it can't.

- **How to learn this:**
  - Anchor: Idempotent means a second plan is empty. Anything else is a bug or a provider quirk to explain.
  - Inspect or break: Run `terragrunt run --all -- plan`, `terragrunt run --all -- state list` and break a disk behind Terraform's back.
  - Recall: Describe destroy order and why.
  - Log: each `ignore_changes` with its reason.
  - Next: Day 5 catches mistakes before merge.

### Do
1. Destroy and rebuild, timing both, then check idempotency:
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac
   time terragrunt run --all -- destroy
   virsh -c qemu:///system list --all; virsh -c qemu:///system net-list --all
   time terragrunt run --all -- apply
   terragrunt run --all -- plan          # every unit: No changes
   kubectl --kubeconfig ~/.kube/lab-iac.yaml -n argocd get applications
   ```
2. Fix anything that wasn't clean: a unit that shows changes on the second plan, a host key prompt, a script that timed out. Commit each fix with a message that says what was wrong.
3. Make drift: `virsh -c qemu:///system destroy iac-w1` (a hard power-off), then `terragrunt plan` in `vms/`. Apply if it offers to start the domain again; otherwise start it with `virsh start` and note the gap in `notes/week-34.md`.
4. List what each unit's state holds and back the state up:
   ```bash
   terragrunt run --all -- state list
   kubectl --context lab-k3s -n tfstate get secret | grep lab-iac
   kubectl --context lab-k3s -n tfstate get secret -l app.kubernetes.io/managed-by=terraform -o yaml > ~/dr-backup/tfstate-$(date +%F).yaml
   ```
5. Break it on purpose: delete the agent's disk behind Terraform's back (`virsh -c qemu:///system destroy iac-w1 && virsh -c qemu:///system vol-delete --pool default iac-w1.qcow2`), then run `terragrunt run --all -- plan` and `apply`. Record what the plan proposed and whether the rebuilt node rejoined the cluster. If the old node object lingers, delete it with kubectl.
6. Commit: `cd ~/k8s-lab && git add . && git commit -m "fix: lab-iac idempotent rebuild"`.

:::details Stuck? What a good run looks like
Destroy removes, in order, the two Helm releases, the kubeconfig file, the domains and their volumes, the cloud-init ISOs, then the network and the base image. Apply reverses that, downloading the image again (several minutes on a slow link). The second `run --all -- plan` reports `No changes` for all three units. After the disk deletion, the plan shows the disk volume to be created and, because the domain references it, the domain replaced; the new agent registers with the same name, so `kubectl get nodes` shows it `Ready` again after K3s starts.
:::

### Check yourself
- How long does a full lab-iac rebuild take, and which unit takes longest?
- Did every unit plan clean after a rebuild? If you added an `ignore_changes`, what's the reason?
- What did Terraform do about the stopped VM and the deleted disk?

Docs: tgrun tfdestroy tflifecycle tfplan

## Day 5: Checks in pre-commit and CI
Goal: Stop broken Terraform and Terragrunt code before it merges, with `fmt`, `validate` and `tflint` in pre-commit and CI, and a `plan` before every push.

### Learn (20 min)
- Static checks need no cluster: `terraform fmt -check`, `terragrunt hcl fmt --check`, `terraform validate` in each module (after `terraform init -backend=false`), and **TFLint**, which catches deprecated syntax, unused declarations, missing version constraints and provider-specific mistakes.
- `plan` needs the real backend and the real providers: lab-k3s for state, libvirt on your host, the lab-iac API. GitHub's runners can't reach any of them, so here `plan` runs locally in a pre-push hook. In a company, the same job runs on a runner inside the network, often posting the plan on the pull request.
- As in week 29, keep the logic in one script, `ci/iac-check.sh`, and call it from both pre-commit and CI so they can't drift apart.
- Reusable modules don't commit a `.terraform.lock.hcl`; the root configurations that use them pin providers. Ignore the lock files that `validate` creates in module folders.

- **How to learn this:**
  - Anchor: Static checks need no cluster; plans do. Keep the logic in one script called from hook and CI.
  - Inspect or break: Run `pre-commit run iac-check --all-files`, `tflint --recursive` and `terragrunt hcl fmt --check`.
  - Recall: Say which checks run in CI and which only locally, and why.
  - Log: each finding from TFLint that validate missed.
  - Next: Day 6 is the gate: rebuild from a clean clone.
- **Tutorial (optional):** [GitHub - antonbabenko/pre-commit-terraform: pre-commit git hooks to take care of Terraform configurations](https://github.com/antonbabenko/pre-commit-terraform). Go to: "3. Add configs and hooks" and "Available Hooks". Why: it lists ready-made hooks for `terraform_fmt`, `terraform_validate`, `terragrunt_fmt` and `tflint`, an alternative to hand-writing `ci/iac-check.sh`. About 10 min.

### Do
1. Install TFLint from its releases and configure it:
   ```bash
   sudo dnf install -y unzip
   TFLINT_VERSION=$(curl -s https://api.github.com/repos/terraform-linters/tflint/releases/latest | jq -r .tag_name)
   curl -sSLo /tmp/tflint.zip https://github.com/terraform-linters/tflint/releases/download/${TFLINT_VERSION}/tflint_linux_amd64.zip
   unzip -o /tmp/tflint.zip -d ~/.local/bin && tflint --version
   ```
   ```hcl .tflint.hcl
   plugin "terraform" {
     enabled = true
     preset  = "recommended"
   }
   ```
   ```bash
   cd ~/k8s-lab && echo 'iac/modules/*/.terraform.lock.hcl' >> .gitignore
   ```
2. Write `ci/iac-check.sh` (fmt, Terragrunt fmt, validate per module, tflint), run it, and fix what it finds.
3. Add two local hooks: the check on every commit that touches `iac/`, and a plan of lab-iac before every push:
   ```yaml .pre-commit-config.yaml
     - repo: local
       hooks:
         - id: iac-check
           name: terraform fmt, validate and tflint
           entry: ci/iac-check.sh
           language: system
           pass_filenames: false
           files: ^(iac/|\.tflint\.hcl$)
         - id: iac-plan
           name: terragrunt plan for lab-iac
           entry: bash -c 'cd iac/live/lab-iac && terragrunt run --all --non-interactive -- plan -lock-timeout=60s'
           language: system
           pass_filenames: false
           files: ^iac/
           stages: [pre-push]
   ```
   ```bash
   pre-commit install && pre-commit install --hook-type pre-push
   pre-commit run iac-check --all-files
   ```
   Add the two hooks to the `local` repo you created in week 29 rather than adding a second one.
4. Write `.github/workflows/iac.yaml` that runs `ci/iac-check.sh` on pull requests that touch `iac/`, with Terraform, TFLint and Terragrunt installed at pinned versions. Push and watch it: `gh pr create --fill --base main --draft && gh pr checks --watch`.
5. Break it on purpose: add `variable "unused" {}` to a module and remove a `version` constraint from another, commit, and read what TFLint and the hook report. Then misindent a `terragrunt.hcl` and see `hcl fmt --check` fail. Fix all three.
6. Commit: `cd ~/k8s-lab && git add . && git commit -m "feat: terraform checks in pre-commit and ci"`.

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
      TG_VERSION: v1.2.4 # replace with the release you run locally (terragrunt --version)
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
Check each action's releases page for its current major version and pin what you tested; the setup actions accept a version input (`terraform_version`, `tflint_version`) if you want CI to match your host exactly. `chmod +x ci/iac-check.sh` before committing. The pre-push plan reads state from lab-k3s and talks to libvirt and lab-iac, so it only runs on the Rocky host; it fails the push if any unit can't plan, not when a plan has changes.
:::

### Check yourself
- Which checks run in CI, which run only on your host, and why the split?
- What did TFLint find that `terraform validate` didn't?
- Why don't reusable modules commit a lock file?

Docs: tflint tflintrules precommit precommitstages setuptf ghactions

## Day 6 (weekend): Phase 8 gate: rebuild from a clean clone, and tag
Goal: Pass the phase 8 gate by rebuilding lab-iac from a fresh clone with one command, write up the result, and tag `iac-done`. Allow about 3 hours.

### Learn (10 min)
- Gate: "Destroy lab-iac completely, then rebuild it from a fresh clone of k8s-lab with one `terragrunt run --all -- apply`: the libvirt network, the VMs, K3s and the Argo CD bootstrap, with every unit's state and lock on lab-k3s. A second plan shows no changes, the checks pass in CI, and the README explains where Terraform stops and GitOps takes over."
- A fresh clone proves the repo is enough: no forgotten local files, no `.terragrunt-cache` doing the work, no edits that were never committed. The only inputs from outside git are your SSH key, your kubeconfig for lab-k3s and the state Secrets on lab-k3s.

- **How to learn this:**
  - Anchor: A clean clone proves the repo is enough. The only external inputs are your SSH key, your kubeconfig and the state on lab-k3s.
  - Inspect or break: Run the rebuild from `/tmp/k8s-lab-gate`, then `terragrunt run --all -- plan` and `kubectl get nodes`.
  - Recall: List the external inputs without notes.
  - Log: anything that only worked from your working copy.
  - Next: Next: use lab-iac as a disposable cluster whenever you need one.

### Do
1. Merge the week's branch first, so the clone has everything:
   ```bash
   cd ~/k8s-lab && git push -u origin phase-08/week-34-lab-iac
   gh pr ready && gh pr checks --watch && gh pr merge --merge
   git switch main && git pull
   ```
2. Destroy lab-iac from your working copy, then rebuild it from a clean clone, timing the apply:
   ```bash
   cd ~/k8s-lab/iac/live/lab-iac && terragrunt run --all -- destroy
   rm -rf /tmp/k8s-lab-gate && git clone git@github.com:$(gh api user -q .login)/k8s-lab.git /tmp/k8s-lab-gate
   cd /tmp/k8s-lab-gate/iac/live/lab-iac
   time terragrunt run --all -- apply
   terragrunt run --all -- plan                       # No changes, every unit
   kubectl --kubeconfig ~/.kube/lab-iac.yaml get nodes
   kubectl --kubeconfig ~/.kube/lab-iac.yaml -n argocd get applications
   ```
3. Show the lock working on the real stack: start `terragrunt apply` in `vms/` and leave it at the prompt, then run `terragrunt plan` in the same unit from a second terminal and see it refused. Answer `no` in the first.
4. Finish the README: a "lab-iac" section with the layout of `iac/`, the rebuild command and its time, where state lives and how it's backed up, the checks, and "Where Terraform stops". Add `iac-done` to the list of milestone tags. Tick the gate on the phase 8 page and write `notes/phase-08.md`.
5. Tag and clean up:
   ```bash
   cd ~/k8s-lab && git add . && git commit -m "docs: lab-iac rebuild and phase 8 gate" && git push
   git tag -a iac-done -m "Phase 8: lab-iac rebuilt from a clean clone with Terragrunt" && git push origin iac-done
   git tag -l
   rm -rf /tmp/k8s-lab-gate
   ```
   Push the README commit through a pull request if `main` is protected.
6. Break it on purpose: before the rebuild, rename `~/.ssh/id_ed25519.pub` aside and run `terragrunt plan` in `vms/`. Read the error from `file()`, then put it back. This is an input from outside git, and the README must name it.
7. Decide what stays running. lab-iac is disposable: destroy it (`terragrunt run --all -- destroy`) to free memory, and rebuild it whenever you want a clean cluster. Keep lab-k3s running, because it holds the Terraform state.

:::details Stuck? Common reasons the clean-clone rebuild fails
- A module or include path that only worked from your working copy: a hard-coded `~/k8s-lab` instead of `get_repo_root()`.
- A file that was never committed: the cloud-init template, the kubeconfig script, `env.hcl`. `git status` in your working copy shows untracked files.
- The pre-commit hooks aren't installed in the clone (`pre-commit install`), which doesn't matter for the rebuild but does for your next commit from there.
- A second plan that isn't empty: go back to Day 4's idempotency fixes.
:::

### Check yourself
- How long did the rebuild from a clean clone take, end to end?
- Which inputs did the rebuild need from outside git, and where is each one kept?
- Could someone else rebuild lab-iac from your README, their own SSH key and access to lab-k3s?

Docs: gtag tgrun tfstatelock boot
