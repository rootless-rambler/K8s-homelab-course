---
week: 32
phase: 8
title: State and modules
short: State and modules
cluster: lab-k3s
branch: phase-08/week-32-state-modules
summary: Learn what the state file holds and how to inspect and change it safely: `terraform state list`, `show`, `mv` and `rm`, `import`, `moved` and `removed` blocks, drift and `-refresh-only`, lifecycle rules and sensitive values. Move state into a Secret on lab-k3s with the kubernetes backend and prove its locking works. Write a module and consume it from a git tag.
lede: Last week the state file was a detail. This week it's the main subject. You look inside it, move it to lab-k3s where it's locked and backed up, refactor code without destroying anything, and see what happens when the cluster and the state disagree. Then you package the team namespace code as a module with a version.
links: tfstate tfk8sbe tfmoved tfmoddev
---
You work on `iac/learn/04-teams` from last Sunday, so the `team-*` namespaces should still be on lab-k3s. If you destroyed them, run `terraform apply` there first.

### What you'll have by Sunday
- State for `04-teams` in a Secret in the `tfstate` namespace on lab-k3s, with locking you've seen working and a backup procedure.
- Refactors done with `moved`, `import` and `removed` blocks, and notes on when the `terraform state` commands are still the right tool.
- `iac/modules/app-namespace`, tagged `app-namespace-v0.1.0` and `v0.2.0`, used from a git ref.

## Day 1: Inside the state file
Goal: Know what the state records, read it with the right commands, and see what goes wrong when it's missing.

### Learn (25 min)
- The state maps each **resource address** (`kubernetes_namespace_v1.team["web"]`) to a real object ID and the attributes Terraform last saw. Without it, Terraform has no idea it created anything.
- Every plan starts with a refresh: Terraform reads the real objects and updates its view, then compares that with your configuration.
- `serial` increases on every write and `lineage` identifies one state's history; Terraform refuses to overwrite a state with a different lineage, which protects you from mixing up two states.
- State holds every attribute, sensitive ones included, in plain text. That's why it never goes into git and why access to it matters as much as access to the cluster.
- Read state with `terraform state list`, `terraform state show ADDRESS`, `terraform show` and `terraform state pull`. Don't edit the JSON by hand.

- **How to learn this:**
  - Anchor: State is the memory: a map from resource address to real object ID, plus attributes. Without it Terraform forgets what it built.
  - Inspect or break: Run `terraform state list`, `terraform state show <address>` and `terraform state pull | head`; move the state file and plan.
  - Recall: Say what state holds, without notes, and why it never goes in git.
  - Log: anything that surprised you inside state (secrets, defaults).
  - Next: Day 2 moves state to a shared, locked backend on lab-k3s.

### Do
1. Start the branch and look at the state from every angle:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-08/week-32-state-modules
   cd iac/learn/04-teams
   terraform state list
   terraform state show 'kubernetes_namespace_v1.team["web"]'
   terraform show | head -40
   terraform state pull | jq '{version, terraform_version, serial, lineage, resources: (.resources | length)}'
   ```
2. Apply a small change (one team's pod quota) and check that `serial` went up by one.
3. Find which attributes Terraform stores for a ConfigMap that you never set yourself (`uid`, `resource_version`, `generation`) with `terraform state show`.
4. Break it on purpose: move the state aside and plan, then try to apply:
   ```bash
   mv terraform.tfstate /tmp/teams.tfstate
   terraform plan          # wants to create everything
   terraform apply         # answer yes: "already exists" errors
   mv /tmp/teams.tfstate terraform.tfstate
   terraform plan          # No changes (or only what the failed apply created)
   ```
   If the failed apply created anything (a ConfigMap in a namespace that existed, for example), the restored state doesn't know about it. Delete it with kubectl or import it on Day 3.
5. Write in `notes/week-32.md` what a lost state costs on a real platform, and why "just import everything" doesn't scale.
6. Commit the notes: `cd ~/k8s-lab && git add notes && git commit -m "notes: terraform state basics"`.

:::details Stuck? What you should see
`terraform state list` prints nine addresses for three teams (namespace, quota and ConfigMap each). After moving the state away, the plan shows `9 to add`; the apply fails on the namespaces with `namespaces "team-web" already exists`, because Terraform tried to create objects it no longer knew about. Putting the file back restores the mapping, and the next plan is clean apart from any partial leftovers.
:::

### Check yourself
- What is a resource address, and what does the state map it to?
- What do `serial` and `lineage` protect against?
- Why is a lost state worse than a lost `.tf` file that's still in git?

Docs: tfstate tfstatecmd tfshow

## Day 2: Remote state on lab-k3s with locking
Goal: Move the state into a Secret on lab-k3s with the kubernetes backend, and prove that two runs can't write it at once.

### Learn (25 min)
- A **backend** decides where state lives. Local state on one laptop can't be shared and isn't locked; a remote backend fixes both.
- Two Kubernetes-hosted options fit this lab. MinIO on lab-k3s with the `s3` backend is closest to cloud practice, but it's one more service to run, with its own credentials, endpoint settings and backups. The `kubernetes` backend is built into Terraform and OpenTofu, needs nothing extra, uses the kubeconfig and RBAC you already have, and locks with a Kubernetes **Lease**. This course uses the kubernetes backend.
- How it stores state: a Secret named `tfstate-<workspace>-<secret_suffix>` (`tfstate-default-teams` here) holds the gzipped state; recent versions split very large states across several Secrets. While a run holds the lock, a Lease named `lock-tfstate-default-teams` records who holds it.
- The costs: anyone who can read Secrets in `tfstate` can read every state, the state is only as available as lab-k3s, and you back it up yourself. Keeping state on lab-k3s also means it lives outside lab-iac, the cluster you'll build in week 34, so destroying lab-iac can never take its own state with it.
- `terraform init -migrate-state` copies local state into a new backend. Backend blocks can't use variables, which is one of the problems Terragrunt solves next week.

- **How to learn this:**
  - Anchor: Remote state is a shared copy; locking is a lease so only one run writes at a time.
  - Inspect or break: Run `kubectl -n tfstate get secret,lease`; start an apply and plan from a second terminal to see the lock.
  - Recall: Explain `terraform force-unlock` and when it is dangerous.
  - Log: lock and backend errors with their cause.
  - Next: Day 3 changes code shape without touching real infrastructure.
- **Tutorial (optional):** [Backend Type: Kubernetes](https://developer.hashicorp.com/terraform/language/backend/kubernetes). Go to: "Example Configuration" and "Configuration Variables". Why: it lists every backend setting (such as `secret_suffix` and `namespace`) with its meaning, so you can see which ones the lab leaves at their defaults. About 10 min.

### Do
1. Create the namespace from a committed manifest. Protect it from Argo CD pruning if you put it under your `lab-infra` Application:
   ```yaml clusters/lab-k3s/tfstate/namespace.yaml
   apiVersion: v1
   kind: Namespace
   metadata:
     name: tfstate
     annotations:
       argocd.argoproj.io/sync-options: Prune=false,Delete=false
   ```
   ```bash
   cd ~/k8s-lab && kubectl --context lab-k3s apply -f clusters/lab-k3s/tfstate/namespace.yaml
   ```
2. Add the backend to `iac/learn/04-teams`, migrate, and check that the local file is now empty:
   ```hcl iac/learn/04-teams/backend.tf
   terraform {
     backend "kubernetes" {
       secret_suffix  = "teams"
       namespace      = "tfstate"
       config_path    = "~/.kube/config"
       config_context = "lab-k3s"
     }
   }
   ```
   ```bash
   cd iac/learn/04-teams
   terraform init -migrate-state      # answer yes
   ls -l terraform.tfstate*; cat terraform.tfstate 2>/dev/null | head -3
   kubectl -n tfstate get secret -l app.kubernetes.io/managed-by=terraform
   kubectl -n tfstate get secret tfstate-default-teams -o jsonpath='{.data.tfstate}' | base64 -d | gunzip | jq .serial
   terraform plan                     # No changes
   rm -f terraform.tfstate terraform.tfstate.backup
   ```
3. Prove the lock works. In terminal 1 run `terraform apply` and leave it at the `Enter a value:` prompt. In terminal 2:
   ```bash
   kubectl -n tfstate get lease
   kubectl -n tfstate get lease lock-tfstate-default-teams -o yaml | grep -E 'holderIdentity|lock-info'
   cd ~/k8s-lab/iac/learn/04-teams && terraform plan            # Error acquiring the state lock
   terraform plan -lock-timeout=3m                               # now answer "no" in terminal 1
   ```
   The second plan waits, then runs as soon as terminal 1 releases the lock.
4. Back up all state Secrets, and store the file with your other recovery data from week 30 (it contains secrets, so keep it out of git):
   ```bash
   kubectl -n tfstate get secret -l app.kubernetes.io/managed-by=terraform -o yaml > ~/dr-backup/tfstate-$(date +%F).yaml
   ```
5. Break it on purpose: start `terraform apply`, and while it waits at the prompt, kill it hard from terminal 2 with `pkill -9 -x terraform`. Run `terraform plan` and read the lock error. Check that the Lease still names a holder, then release it with `terraform force-unlock <LOCK-ID>` using the ID from the error message.
6. Add a line about the state backup to the recovery data section of `README.md`, then commit: `cd ~/k8s-lab && git add README.md clusters iac notes && git commit -m "feat: terraform state in kubernetes backend on lab-k3s"`.

:::details Stuck? Reference solution and expected output
The lock error in terminal 2 looks like this (IDs and times differ):
```text
Error: Error acquiring the state lock

Error message: ... lock-tfstate-default-teams ...
Lock Info:
  ID:        3f1c...
  Path:
  Operation: OperationTypeApply
  Who:       you@rocky
```
To give Terraform its own identity instead of your admin kubeconfig, make a ServiceAccount in `tfstate` with a Role that allows `get`, `list`, `create`, `update` and `delete` on `secrets` and `leases` (API group `coordination.k8s.io`) in that namespace only, plus whatever the managed resources need. For this lab, your admin context is fine; write down that you chose it.
:::

### Check yourself
- Why did this course pick the kubernetes backend over MinIO, and what does that choice cost?
- What Kubernetes object holds the lock, and what does it record while an apply runs?
- When is `force-unlock` safe, and when would it be dangerous?

Docs: tfbackend tfk8sbe tfstatelock tfunlock leases

## Day 3: Refactor with moved, import and removed blocks
Goal: Rename resources, adopt objects created outside Terraform and stop managing others, all through reviewed plans rather than direct state edits.

### Learn (25 min)
- Renaming a resource in code changes its address, so a plan would destroy the old object and create a new one. A `moved { from = ..., to = ... }` block tells Terraform it's the same object; the plan shows a move and nothing else. Moved blocks are kept in the code for a while so every copy of the state gets updated.
- An `import { to = ..., id = ... }` block adopts an existing object. `terraform plan -generate-config-out=generated.tf` writes a starting resource block for you, which you then clean up. The ID format depends on the resource: a namespace's ID is its name, a ConfigMap's is `namespace/name`.
- A `removed` block with `lifecycle { destroy = false }` drops an object from state but leaves it running.
- The older commands still exist: `terraform state mv`, `terraform state rm` and `terraform import`. They change state immediately, with no plan to review. Use them for one-off repairs; use blocks for anything a teammate should review.

- **How to learn this:**
  - Anchor: `moved`, `import` and `removed` are refactors you can review in a plan. State commands are the same changes without a review.
  - Inspect or break: Read the plan after each block; use `terraform plan -generate-config-out=generated.tf` for an import.
  - Recall: Say which block fits rename, adopt and stop-managing, without notes.
  - Log: each plan that wanted to destroy and recreate, and the block that fixed it.
  - Next: Day 4 handles changes made outside Terraform and protection rules.
- **Tutorial (optional):** [Import Terraform configuration](https://developer.hashicorp.com/terraform/tutorials/state/state-import). Go to: "Define import block" and "Generate configuration". Why: it practises `import` blocks and `-generate-config-out` on a local Docker container, so you can try them without touching lab-k3s. About 15 min.

### Do
1. Rename the ConfigMap resource from `info` to `team_info` in `main.tf` and run `terraform plan` without a moved block: note the destroys. Then add the block and plan again:
   ```hcl iac/learn/04-teams/refactor.tf
   moved {
     from = kubernetes_config_map_v1.info
     to   = kubernetes_config_map_v1.team_info
   }
   ```
   Apply when the plan says `has moved to` and `0 to destroy`.
2. Create an object outside Terraform, then import it with generated configuration:
   ```bash
   kubectl create namespace legacy-app
   kubectl -n legacy-app create configmap app-config --from-literal=owner=ops
   ```
   ```hcl iac/learn/04-teams/import.tf
   import {
     to = kubernetes_namespace_v1.legacy
     id = "legacy-app"
   }

   import {
     to = kubernetes_config_map_v1.legacy
     id = "legacy-app/app-config"
   }
   ```
   ```bash
   terraform plan -generate-config-out=generated.tf
   less generated.tf        # trim it to the attributes you want to manage
   terraform plan           # 2 to import, 0 to add, 0 to change
   terraform apply
   ```
3. Stop managing the legacy namespace without deleting it: delete its resource blocks from `generated.tf`, delete `import.tf`, and add:
   ```hcl iac/learn/04-teams/refactor.tf
   removed {
     from = kubernetes_config_map_v1.legacy
     lifecycle {
       destroy = false
     }
   }

   removed {
     from = kubernetes_namespace_v1.legacy
     lifecycle {
       destroy = false
     }
   }
   ```
   Plan (`will no longer be managed by Terraform`), apply, and check `kubectl get ns legacy-app` still exists. Then `kubectl delete ns legacy-app`.
4. Try the CLI equivalents once, so you know them: `terraform state mv 'kubernetes_config_map_v1.team_info["ml"]' 'kubernetes_config_map_v1.team_info["ml2"]'`, see the next plan want to fix the mismatch, then move it back the same way. Note that nothing asked you to confirm.
5. Break it on purpose: import the ConfigMap again with `id = "app-config"` (no namespace) and read the error. Then point an import at a namespace that doesn't exist. Remove the broken blocks.
6. Commit: `cd ~/k8s-lab && git add iac && git commit -m "refactor: moved, import and removed blocks"`.

:::details Stuck? What the plans should say
With the moved block: `kubernetes_config_map_v1.info["web"] has moved to kubernetes_config_map_v1.team_info["web"]` for each team, and `Plan: 0 to add, 0 to change, 0 to destroy`. With the import blocks: `Plan: 2 to import, 0 to add, 0 to change, 0 to destroy`. If the plan also shows changes, your trimmed `generated.tf` differs from the live object; make them match or accept the change knowingly. The wrong ConfigMap ID fails with an error that asks for the `namespace/name` form.
:::

### Check yourself
- What would have happened to the ConfigMaps if you'd renamed the resource without a moved block?
- Why prefer an `import` block over `terraform import`?
- What's the difference between deleting a resource block and adding a `removed` block with `destroy = false`?

Docs: tfmoved tfimport tfgenconfig tfremoved tfstatemv tfstaterm

## Day 4: Drift, lifecycle rules and sensitive values
Goal: Handle changes made outside Terraform on purpose, protect important objects with lifecycle rules, and understand what "sensitive" does and doesn't hide.

### Learn (25 min)
- **Drift** is any difference between the real object and the state. A normal plan proposes reverting it. `terraform plan -refresh-only` shows only the drift, and `terraform apply -refresh-only` writes reality into state without changing any object. Your configuration still differs afterwards, so the next normal plan proposes the revert again; you then decide whether to change the code or let Terraform win.
- `lifecycle` rules: `ignore_changes` for attributes another tool owns (annotations added by a controller, replicas owned by an HPA), `prevent_destroy` for things that must never be deleted by a plan, `create_before_destroy` for replacements without a gap, `replace_triggered_by` to replace one resource when another changes.
- `sensitive = true` on a variable or output hides the value in plans and logs. It doesn't encrypt anything: the value is still in the state. Newer Terraform versions add ephemeral values and write-only arguments that are never stored; check your provider's docs to see whether a resource offers one.

- **How to learn this:**
  - Anchor: Drift is reality changing behind state. `ignore_changes` and `prevent_destroy` are explicit decisions about it.
  - Inspect or break: Run `terraform plan -refresh-only`, and `terraform state pull | grep` for a sensitive value to see what `sensitive` hides.
  - Recall: Say what `sensitive = true` hides and what it does not.
  - Log: each ignored attribute with its reason.
  - Next: Day 5 packages the code as a module.
- **Tutorial (optional):** [Manage sensitive data in your configuration](https://developer.hashicorp.com/terraform/language/state/sensitive-data). Go to: "Hide sensitive variables and outputs" and "State security best practices". Why: it contrasts `sensitive`, ephemeral values and write-only arguments, showing which of them actually keep a value out of state. About 15 min.

### Do
1. Make drift by hand: `kubectl label ns team-web owner=alice` and `kubectl annotate ns team-web note=manual`. Run `terraform plan -refresh-only`, then a normal `terraform plan`, and compare the two outputs.
2. Decide per change: keep the label by adding it to the code, and let a controller's annotations alone with `ignore_changes`:
   ```hcl
   resource "kubernetes_namespace_v1" "team" {
     for_each = var.teams
     metadata {
       name   = "team-${each.key}"
       labels = merge(local.labels, { "lab.example/team" = each.key })
     }
     lifecycle {
       ignore_changes  = [metadata[0].annotations]
       prevent_destroy = true
     }
   }
   ```
   To keep the label, add `owner = optional(string)` to the team object type, merge `{ owner = each.value.owner }` into the labels when it isn't null, and set `owner = "alice"` for `web` in `terraform.tfvars`. Plan, and check the plan is clean.
3. Add a sensitive value: a `random_password` per team and a `kubernetes_secret_v1` named `team-db` holding it, plus a sensitive output. Apply, then see where the value is still readable:
   ```bash
   terraform output team_passwords                     # (sensitive value)
   terraform output -json team_passwords | jq .
   terraform state pull | jq '.resources[] | select(.type=="random_password") | .instances[0].attributes.result'
   kubectl auth can-i get secrets -n tfstate --as=system:serviceaccount:default:default
   ```
4. Break it on purpose: remove `ml` from `terraform.tfvars` and run `terraform plan`; read the `prevent_destroy` error. Put `ml` back. Then try `terraform destroy` and read the same error.
5. Commit: `cd ~/k8s-lab && git add iac && git commit -m "feat: lifecycle rules and sensitive values"`.

:::details Stuck? Reference solution for the secret (write yours first)
```hcl iac/learn/04-teams/secrets.tf
resource "random_password" "team" {
  for_each = var.teams
  length   = 24
  special  = false
}

resource "kubernetes_secret_v1" "team_db" {
  for_each = var.teams
  metadata {
    name      = "team-db"
    namespace = kubernetes_namespace_v1.team[each.key].metadata[0].name
  }
  data = {
    password = random_password.team[each.key].result
  }
}

output "team_passwords" {
  value     = { for k, p in random_password.team : k => p.result }
  sensitive = true
}
```
Add `random = { source = "hashicorp/random", version = "~> 3.6" }` to `required_providers` and run `terraform init` first. The password is readable with `terraform output -json`, in the state, and in the Secret itself, so whoever can read Secrets in `tfstate` can read every password Terraform ever generated. That's the real access boundary.
:::

### Check yourself
- After `apply -refresh-only`, why does the next normal plan still want to change the namespace?
- Which lifecycle rule would you use for replicas that an HPA owns?
- Where can a `sensitive = true` value still be read?

Docs: tfplan tflifecycle tfsensitive

## Day 5: Write a module
Goal: Turn the team namespace code into a reusable module with clear inputs and outputs, and move the existing objects into it with no downtime.

### Learn (25 min)
- A module is any folder of `.tf` files. The folder you run Terraform in is the **root module**; it calls **child modules** with `module` blocks, passing inputs and reading outputs as `module.NAME.OUTPUT`.
- The standard layout: `main.tf`, `variables.tf`, `outputs.tf`, `versions.tf` (`required_providers` only) and a `README.md`. Child modules don't configure providers; the caller does and they're passed down.
- Design the interface first: a few well-named inputs with types and defaults, `optional()` attributes for object fields, outputs for anything a caller might need. Use `count = condition ? 1 : 0` for optional resources.
- Moving resources from the root into a module changes their addresses, so you need one `moved` block per instance. `moved` blocks can't loop, which is why you design modules early.

- **How to learn this:**
  - Anchor: A module is a function: variables in, resources inside, outputs out. Keep provider configuration in the caller.
  - Inspect or break: Run `terraform state list` before and after the move to see addresses change with no resource changes; `terraform validate` per module.
  - Recall: Write a module's file layout from memory.
  - Log: address mismatches in `moved` blocks.
  - Next: Day 6 versions the module with git tags.
- **Tutorial (optional):** [Standard Module Structure](https://developer.hashicorp.com/terraform/language/modules/develop/structure). Go to: the file layout list near the top of the page (`main.tf`, `variables.tf`, `outputs.tf`, `README.md`). Why: it gives the conventions for file names, README and examples that the day's module follows only in part. About 10 min.

### Do
1. Write `iac/modules/app-namespace` with inputs `name`, `labels`, `quota` (an optional object of `cpu`, `memory` and `pods`), `config` (a map of strings) and `config_name` (default `app-config`), and outputs `name` and `quota_enabled`.
2. Replace the three team resources in `04-teams` with one module call:
   ```hcl iac/learn/04-teams/main.tf
   module "team" {
     source   = "../../modules/app-namespace"
     for_each = var.teams

     name        = "team-${each.key}"
     labels      = merge({ "lab.example/team" = each.key }, each.value.owner == null ? {} : { owner = each.value.owner })
     quota       = { cpu = each.value.cpu, memory = each.value.memory, pods = each.value.pods }
     config      = { team = each.key }
     config_name = "team-info"
   }
   ```
   Point the Day 4 secret at `module.team[each.key].name`, and remove the old `moved` blocks from Day 3 (that move has been applied to the only copy of this state).
3. Add one `moved` block per instance, three for each team:
   ```hcl iac/learn/04-teams/refactor.tf
   moved {
     from = kubernetes_namespace_v1.team["web"]
     to   = module.team["web"].kubernetes_namespace_v1.this
   }
   moved {
     from = kubernetes_resource_quota_v1.team["web"]
     to   = module.team["web"].kubernetes_resource_quota_v1.this[0]
   }
   moved {
     from = kubernetes_config_map_v1.team_info["web"]
     to   = module.team["web"].kubernetes_config_map_v1.this[0]
   }
   # repeat for data and ml
   ```
4. Run `terraform init` (it must install the module), then `terraform plan` until it shows only moves and `0 to add, 0 to change, 0 to destroy`. Apply.
5. Break it on purpose: give the module's namespace `lifecycle { prevent_destroy = var.protect }` and run `terraform validate`; read why lifecycle can't use variables. Remove it. Then put a `provider "kubernetes"` block inside the module and run `terraform plan`; note what goes wrong with `for_each` on a module that configures its own provider. Remove it.
6. Commit: `cd ~/k8s-lab && git add iac && git commit -m "feat: app-namespace module, teams moved into it"`.

:::details Stuck? Reference solution (write yours first)
```hcl iac/modules/app-namespace/versions.tf
terraform {
  required_version = ">= 1.6"
  required_providers {
    kubernetes = {
      source  = "hashicorp/kubernetes"
      version = ">= 3.0"
    }
  }
}
```
```hcl iac/modules/app-namespace/variables.tf
variable "name" {
  type        = string
  description = "Namespace name."
}

variable "labels" {
  type        = map(string)
  default     = {}
  description = "Extra labels for the namespace."
}

variable "quota" {
  type = object({
    cpu    = optional(string, "1")
    memory = optional(string, "1Gi")
    pods   = optional(number, 10)
  })
  default     = null
  description = "Resource quota. Null means no quota."
}

variable "config" {
  type        = map(string)
  default     = {}
  description = "Keys for a ConfigMap. Empty means no ConfigMap."
}

variable "config_name" {
  type    = string
  default = "app-config"
}
```
```hcl iac/modules/app-namespace/main.tf
locals {
  labels = merge({ "app.kubernetes.io/managed-by" = "terraform" }, var.labels)
}

resource "kubernetes_namespace_v1" "this" {
  metadata {
    name   = var.name
    labels = local.labels
  }
  lifecycle {
    ignore_changes = [metadata[0].annotations]
  }
}

resource "kubernetes_resource_quota_v1" "this" {
  count = var.quota == null ? 0 : 1
  metadata {
    name      = "quota"
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  spec {
    hard = {
      "requests.cpu"    = var.quota.cpu
      "requests.memory" = var.quota.memory
      pods              = var.quota.pods
    }
  }
}

resource "kubernetes_config_map_v1" "this" {
  count = length(var.config) > 0 ? 1 : 0
  metadata {
    name      = var.config_name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  data = var.config
}
```
```hcl iac/modules/app-namespace/outputs.tf
output "name" {
  value = kubernetes_namespace_v1.this.metadata[0].name
}

output "quota_enabled" {
  value = var.quota != null
}
```
If the plan wants to change labels, compare the module's labels with the Day 4 ones: the merge in the module call must produce exactly the same map. `prevent_destroy` from Day 4 is gone now, because a module can't switch it per caller; that's a design trade-off worth a line in the README.
:::

### Check yourself
- Why doesn't a child module configure its own provider?
- How many `moved` blocks did this refactor need, and why can't one block cover all teams?
- What's in your module's interface, and what did you deliberately leave out?

Docs: tfmodules tfmoddev tfmodstruct tfmodprov tfmoved

## Day 6 (weekend): Module versions from git tags
Goal: Publish the module as a versioned git tag, consume it by ref, ship a new version, and upgrade one caller at a time. Allow about 3 hours.

### Learn (15 min)
- A module source can be a local path, a registry address or a git URL. A git source with `?ref=` pins a tag, branch or commit: `git::ssh://git@github.com/USER/k8s-lab.git//iac/modules/app-namespace?ref=app-namespace-v0.1.0`. The `//` separates the repository from the folder inside it.
- Local paths are always "latest", which is fine inside one repo while you develop. Pinned refs let other configurations (and next week, prod) stay on a known version while you change the module.
- `terraform init` downloads modules into `.terraform/modules`. After changing a `ref`, run `terraform init` (or `init -upgrade`) again; `plan` alone fails because the installed module no longer matches.
- Version the module with semantic versioning in the tag name, and keep a short changelog in its README.

- **How to learn this:**
  - Anchor: A tag pins a module version, so a change reaches callers only when they upgrade.
  - Inspect or break: Run `terraform init -upgrade` after changing `?ref=`; read the plan for each caller.
  - Recall: Explain how two callers can be on different versions, without notes.
  - Log: tag and ref errors.
  - Next: Week 33 adds Terragrunt to keep many callers DRY.

### Do
1. Add a `README.md` to the module (purpose, inputs, outputs, an example, a changelog with `v0.1.0`), commit, push the branch, and tag:
   ```bash
   cd ~/k8s-lab && git add iac/modules && git commit -m "docs: app-namespace module readme"
   git push -u origin phase-08/week-32-state-modules
   git tag -a app-namespace-v0.1.0 -m "app-namespace module v0.1.0" && git push origin app-namespace-v0.1.0
   ```
2. Switch `04-teams` to the tag, install and plan (expect no changes):
   ```bash
   cd iac/learn/04-teams
   sed -i 's|source   = "../../modules/app-namespace"|source   = "git::ssh://git@github.com/'"$(gh api user -q .login)"'/k8s-lab.git//iac/modules/app-namespace?ref=app-namespace-v0.1.0"|' main.tf
   grep source main.tf         # or edit the line by hand
   terraform init && terraform plan
   ls .terraform/modules/
   ```
3. Make `v0.2.0`: add an optional `limits` input that creates a `kubernetes_limit_range_v1` with default container requests and limits when set. Update the changelog, commit, push, and tag `app-namespace-v0.2.0`.
4. Upgrade the caller: set `limits` for `data` only, change the ref to `v0.2.0`, then `terraform init` and `terraform plan` (expect one LimitRange to add). Apply and check `kubectl describe limitrange -n team-data`.
5. Break it on purpose: change the ref to `app-namespace-v0.3.0` (which doesn't exist) and run `terraform plan`, then `terraform init`; read both errors. Put `v0.2.0` back.
6. Write up the week in `notes/week-32.md` (state, backend choice, refactor blocks, module versioning), then merge:
   ```bash
   cd ~/k8s-lab && git add . && git commit -m "feat: app-namespace v0.2.0 consumed from a git tag"
   git push && gh pr create --fill --base main && gh pr checks --watch && gh pr merge --merge
   ```

:::details Stuck? Reference solution for the limits input (write yours first)
```hcl iac/modules/app-namespace/limits.tf
variable "limits" {
  type = object({
    default_cpu            = optional(string, "200m")
    default_memory         = optional(string, "256Mi")
    default_request_cpu    = optional(string, "50m")
    default_request_memory = optional(string, "64Mi")
  })
  default     = null
  description = "Default container requests and limits. Null means no LimitRange."
}

resource "kubernetes_limit_range_v1" "this" {
  count = var.limits == null ? 0 : 1
  metadata {
    name      = "defaults"
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  spec {
    limit {
      type = "Container"
      default = {
        cpu    = var.limits.default_cpu
        memory = var.limits.default_memory
      }
      default_request = {
        cpu    = var.limits.default_request_cpu
        memory = var.limits.default_request_memory
      }
    }
  }
}
```
In the caller, `limits = each.key == "data" ? {} : null` turns it on for one team with all defaults. Terraform needs SSH access to GitHub for the `git::ssh://` source; the key you push with already works. If init reports that the module source changed, that's the expected message after editing a `ref`.
:::

### Check yourself
- Why did `plan` fail after you changed the `ref` until you ran `init`?
- When would you point a caller at a local path, and when at a tag?
- Which callers would get `v0.2.0` if a second configuration still pins `v0.1.0`?

Docs: tfmodsrc tfmoddev tfinit gtag
