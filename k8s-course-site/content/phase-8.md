---
phase: 8
name: IaC
weeks: Weeks 31 to 34
span: 4
cluster: lab-k3s and lab-iac
title: Infrastructure as code: Terraform and Terragrunt
art: p8
cka: no
links: tfintro tg tofu tflibvirt
---
Infrastructure as code with Terraform and Terragrunt: describe the VMs, the network and the cluster bootstrap in code, keep the state safely on lab-k3s, and build or destroy a whole cluster with one command.

## Intro
Phase 7 made git the source of truth for what runs inside the clusters. Phase 8 does the same for the layer underneath: the libvirt network, the VMs and the add-ons a new cluster needs before GitOps can take over. You learn Terraform on things that can't hurt (files on disk, then a namespace on lab-k3s), add remote state and modules, use Terragrunt to keep dev and prod DRY, and finish with lab-iac, a disposable K3s cluster in KVM VMs that you rebuild from a clean clone. Everything works the same with OpenTofu: replace `terraform` with `tofu`.

## Concepts: What you need to understand

### Declarative infrastructure and the plan
You write the end state in HCL; Terraform compares it with its state file and the real world and shows a plan of creates, updates and destroys. Nothing changes until you apply, so you always read the plan first.
Docs: tfintro tfplan

### Providers, resources and data sources
A provider is a plugin that talks to one API (local files, Kubernetes, Helm, libvirt). Resources are things Terraform creates and owns; data sources only read things that already exist.
Docs: tfprov tfdata

### State is the memory
The state file maps every resource address to a real object. Lose it and Terraform forgets what it built; edit it carelessly and it destroys the wrong thing. It can contain secrets in plain text, so it never goes into git. Remote state with locking stops two runs from writing at once.
Docs: tfstate tfstatelock tfk8sbe

### Refactor without destroying
`moved` blocks rename or move resources, `import` blocks adopt objects that already exist, and `removed` blocks stop managing something without deleting it. Each one is reviewed in a plan like any other change, unlike the older `terraform state` commands.
Docs: tfmoved tfimport tfremoved

### Modules and versions
A module is a folder of `.tf` files with inputs and outputs. Root configurations call modules; a module from a git tag (`?ref=`) gives every caller a fixed version, and you upgrade callers one at a time.
Docs: tfmoddev tfmodsrc

### Terragrunt keeps it DRY
One `root.hcl` holds the backend and shared settings. Every unit is a folder with a `terragrunt.hcl` that includes it, points at a module and sets inputs. `dependency` blocks pass outputs between units, and `terragrunt run --all` runs them in dependency order.
Docs: tg tgroot tgdep tgrun

### Where Terraform stops
Terraform builds what has to exist before a cluster can run anything: networks, VMs, the cluster itself and a bootstrap (Argo CD and its first Application). From then on GitOps owns the apps. If one object is managed by both tools, they fight over it.
Docs: boot tfhelmrel

| Layer | Owner | How it changes |
|---|---|---|
| libvirt network, base image, VMs, cloud-init | Terraform and Terragrunt units | edit `iac/`, then `terragrunt run --all -- apply` |
| K3s install and kubeconfig | cloud-init from the `vms` unit | change the module, rebuild the VMs |
| Argo CD install and its first Application | Terraform (`addons` unit) | change chart versions or inputs in `iac/` |
| Apps and their configuration | Argo CD (or Flux), from git | pull request to `main` |
| Terraform state and locks | Secrets and Leases on lab-k3s | written by every run |

Bootstrap order for `lab-iac`, from a bare host to GitOps reconciling apps: prepare the host (libvirt group, `default` pool, SSH key, `lab-k3s` for state); apply `network`; apply `vms` and wait for K3s and the kubeconfig; apply `addons` to install Argo CD and its first Application; from then on Argo CD syncs apps from git and Terraform leaves them alone. To rebuild, destroy and apply again; to change an app, change git.

### How to learn this phase
- **Mental model:** Terraform owns things with a lifecycle (create, rarely change, destroy); GitOps owns things that change daily. Ask "who owns this object?" for everything you create.
- **Inspect:** `terraform plan`, `terraform state list`, `terragrunt render`, `terragrunt list --dag --tree`.
- **Recall:** write the plan, apply, refactor and handoff loop from memory each week.
- **Log:** every unexpected plan, with its cause, in `notes/mistakes.md`.

## Commands: Commands and code

```bash Install on Rocky Linux and the core loop
sudo dnf install -y dnf-plugins-core
sudo dnf config-manager --add-repo https://rpm.releases.hashicorp.com/RHEL/hashicorp.repo
sudo dnf install -y terraform && terraform version

terraform init            # download providers, set up the backend
terraform fmt -recursive && terraform validate
terraform plan -out=tfplan
terraform apply tfplan
terraform destroy
```

```hcl State in a Secret on lab-k3s
terraform {
  backend "kubernetes" {
    secret_suffix  = "teams"        # Secret tfstate-default-teams
    namespace      = "tfstate"
    config_path    = "~/.kube/config"
    config_context = "lab-k3s"
  }
}
# terraform init -migrate-state
# kubectl -n tfstate get secret,lease
```

```hcl Refactor in code, not by hand
moved {
  from = kubernetes_namespace_v1.team
  to   = module.team["web"].kubernetes_namespace_v1.this
}

import {
  to = kubernetes_namespace_v1.legacy
  id = "legacy-app"
}

removed {
  from = kubernetes_config_map_v1.old
  lifecycle { destroy = false }
}
```

```hcl iac/live/root.hcl
remote_state {
  backend = "kubernetes"
  generate = {
    path      = "backend.tf"
    if_exists = "overwrite_terragrunt"
  }
  config = {
    secret_suffix  = replace(path_relative_to_include(), "/", "-")
    namespace      = "tfstate"
    config_path    = "~/.kube/config"
    config_context = "lab-k3s"
  }
}
```

```bash Terragrunt from the live folder
cd iac/live/lab-iac
terragrunt run --all -- plan       # was: terragrunt run-all plan
terragrunt run --all -- apply      # adds -auto-approve for every unit
terragrunt list --dag --tree
terragrunt run --all -- destroy    # reverse dependency order
terragrunt hcl fmt --check
```

## Gate: Rebuild lab-iac from a clean clone
Destroy lab-iac completely, then rebuild it from a fresh clone of k8s-lab with one `terragrunt run --all -- apply`: the libvirt network, the VMs, K3s and the Argo CD bootstrap, with every unit's state and lock on lab-k3s. A second plan shows no changes, the checks pass in CI, and the README explains where Terraform stops and GitOps takes over. Tag `iac-done`.

## Quiz: Check yourself
1. What does terraform plan compare to decide what to change?
   - [x] Your configuration against the state and the real objects
   - [ ] Your configuration against the last git commit
   - [ ] The provider's latest release against the lock file
   - [ ] The live cluster against Argo CD
   Why: Plan refreshes state from the real world, then diffs it with the configuration you wrote.
2. Why must terraform.tfstate stay out of git?
   - [x] It can hold secrets in plain text and goes stale as soon as someone else applies
   - [ ] It is too large for git
   - [ ] Terraform refuses to read state from a git repo
   - [ ] It changes on every terraform fmt
   Why: State records every attribute, sensitive ones included. A remote backend with locking is the shared copy.
3. You renamed a resource in code. How do you stop Terraform from destroying and recreating it?
   - [x] Add a moved block from the old address to the new one
   - [ ] Run terraform fmt
   - [ ] Add lifecycle ignore_changes
   - [ ] Delete the state file and import everything again
   Why: A moved block tells Terraform the object is the same, so the plan shows a move and no replacement.
4. In current Terragrunt, how do you plan every unit under a folder?
   - [x] terragrunt run --all -- plan
   - [ ] terragrunt run-all plan, the only supported form
   - [ ] terraform plan -recursive
   - [ ] terragrunt plan --terragrunt-all
   Why: The 2025 CLI redesign replaced run-all with the run command and its --all flag.
5. Where should Argo CD's own apps live once lab-iac is bootstrapped?
   - [x] In git, synced by Argo CD; Terraform only installs Argo CD and its first Application
   - [ ] In Terraform, as one helm_release per app
   - [ ] In both, so either tool can fix drift
   - [ ] In the Terraform state file
   Why: Terraform builds the platform and the bootstrap; GitOps owns everything above it. Two owners for one object means they undo each other's changes.
