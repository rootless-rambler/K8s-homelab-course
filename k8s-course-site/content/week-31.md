---
week: 31
phase: 8
title: Terraform basics
short: Terraform basics
cluster: lab-k3s
branch: phase-08/week-31-terraform
summary: Install Terraform (or OpenTofu) on the Rocky host and learn the core loop: write HCL, then `init`, `plan`, `apply` and `destroy`. Practise variables, outputs, locals, `for_each`, `count` and data sources with the local and random providers, then manage a namespace, a ConfigMap and a Helm release on lab-k3s with the kubernetes and helm providers.
lede: So far you've built everything with scripts and YAML. This week you meet a tool that remembers what it built and works out the difference by itself. You start with providers that only touch files on your disk, practise the language and the plan/apply loop until they feel routine, then point Terraform at lab-k3s.
links: tfintro tfinstall tflang tfcli
---
Terraform code for this phase lives under `iac/` in k8s-lab. This week's experiments go in `iac/learn/`; from week 32 on, reusable modules go in `iac/modules/` and Terragrunt configuration in `iac/live/`. Everything here also works with OpenTofu: install it and type `tofu` wherever you see `terraform`.

### What you'll have by Sunday
- Terraform installed from the HashiCorp repository, a `.gitignore` that keeps state and provider binaries out of git, and the lock files committed.
- Four small configurations in `iac/learn/`, from a local file up to team namespaces on lab-k3s.
- A Helm release on lab-k3s that Terraform created, upgraded and destroyed, and notes on what Terraform does and doesn't notice.

## Day 1: Install Terraform and run the core loop
Goal: Install Terraform on the Rocky host, understand what it's for, and take one resource through `init`, `plan`, `apply` and `destroy`.

### Learn (25 min)
- Terraform is declarative: you describe the end state in HCL (HashiCorp Configuration Language) and Terraform works out the steps. A **provider** is a plugin that talks to one API; a **resource** is an object Terraform creates and owns.
- The loop: `init` downloads providers and sets up state storage, `plan` shows what would change, `apply` makes the change and records it in the **state** file, `destroy` removes everything the state lists.
- `init` writes `.terraform.lock.hcl`, which records the exact provider versions and checksums it chose. Commit it, like a package lock file, so every machine uses the same providers. The `.terraform/` folder (provider binaries) and `terraform.tfstate` stay out of git.
- Licensing: HashiCorp moved Terraform to the Business Source License in 2023. **OpenTofu** is the open-source fork under the Linux Foundation; its `tofu` command is a drop-in replacement and reads the same `.tf` files. This course works with either. They are drifting apart slowly at the edges (OpenTofu has state encryption, for example), so check the docs for the tool you use.

- **How to learn this:**
  - Anchor: Terraform compares three things: your configuration, its state and the real world. Plan is the diff; apply makes it true.
  - Inspect or break: Run `terraform plan`, `terraform show` and `terraform state list`; delete the managed file by hand and plan again.
  - Recall: Write the init, plan, apply, destroy loop and what each stage touches, from memory.
  - Log: every init, provider or syntax error and its cause.
  - Next: Day 2 makes the configuration reusable with variables, locals and outputs.

### Do
1. Start the branch and install Terraform from HashiCorp's RHEL repository (Rocky uses the same packages):
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-08/week-31-terraform
   sudo dnf install -y dnf-plugins-core
   sudo dnf config-manager --add-repo https://rpm.releases.hashicorp.com/RHEL/hashicorp.repo
   sudo dnf install -y terraform
   terraform version
   terraform -install-autocomplete && source ~/.bashrc
   ```
   If your `dnf` is dnf5 (`dnf --version` says 5), the repo command is `sudo dnf config-manager addrepo --from-repofile=https://rpm.releases.hashicorp.com/RHEL/hashicorp.repo`.
2. Optional, to try OpenTofu side by side, use its installer with the RPM method (read the script before you run it):
   ```bash
   curl --proto '=https' --tlsv1.2 -fsSL https://get.opentofu.org/install-opentofu.sh -o /tmp/install-opentofu.sh
   less /tmp/install-opentofu.sh
   bash /tmp/install-opentofu.sh --install-method rpm
   tofu version
   ```
3. Keep state, provider binaries and plans out of git:
   ```bash
   cat >> .gitignore <<'EOF'
   # Terraform and Terragrunt
   .terraform/
   *.tfstate
   *.tfstate.*
   *.tfplan
   tfplan
   crash.log
   .terragrunt-cache/
   iac/learn/*/out/
   EOF
   ```
4. Write the first configuration, which manages one file on disk:
   ```hcl iac/learn/01-local/main.tf
   terraform {
     required_version = ">= 1.6"
     required_providers {
       local = {
         source  = "hashicorp/local"
         version = "~> 2.5" # check the registry for the current major version
       }
     }
   }

   resource "local_file" "hello" {
     filename        = "${path.module}/out/hello.txt"
     content         = "Hello from Terraform\n"
     file_permission = "0644"
   }
   ```
5. Run the loop and look at what each step leaves behind:
   ```bash
   cd iac/learn/01-local
   terraform init
   ls -a; cat .terraform.lock.hcl
   terraform plan          # 1 to add
   terraform apply         # type yes
   cat out/hello.txt
   terraform plan          # No changes
   jq '.resources[0].instances[0].attributes | {filename, content}' terraform.tfstate
   ```
6. Break it on purpose: change the file by hand (`echo tampered > out/hello.txt`) and run `terraform plan`. Then delete it and plan again. Read how Terraform describes each case, run `terraform apply` to put it back, then `terraform destroy`.
7. Commit (the lock file goes in, the state doesn't): `cd ~/k8s-lab && git add .gitignore iac && git status --short && git commit -m "feat: terraform installed, first local config"`.

:::details Stuck? What the break-it plans should show
A changed file shows `local_file.hello must be replaced`, because the local provider treats `content` as something it can't update in place, so it deletes and recreates the file. A deleted file shows `1 to add`: during the refresh Terraform found the object gone and dropped it from state. In both cases `git status` should list `.terraform.lock.hcl` and `main.tf`, never `terraform.tfstate` or `.terraform/`.
:::

### Check yourself
- What are the four commands in the core loop, and which one changes nothing?
- Why is `.terraform.lock.hcl` committed but `terraform.tfstate` ignored?
- How did Terraform notice that you edited the file by hand?

Docs: tfintro tfinstall tfinit tfplan tflockfile tofuinst

## Day 2: Variables, outputs, locals and the random provider
Goal: Make a configuration reusable with typed, validated variables, derive values with locals, and expose results with outputs.

### Learn (25 min)
- A **variable** has a type (`string`, `number`, `bool`, `list(...)`, `map(...)`, `object({...})`), an optional default and optional `validation` blocks. Values come from (lowest to highest priority) defaults, `TF_VAR_name` environment variables, `terraform.tfvars`, `*.auto.tfvars`, then `-var-file` and `-var` on the command line.
- **Locals** are named expressions inside a module: build a name prefix once, use it everywhere. **Outputs** print values after apply and let other configurations read them.
- References make the dependency graph: if resource B uses `A.id`, Terraform creates A first. You rarely need `depends_on`.
- The random provider makes values once and stores them in state, so they stay the same until you replace the resource. `random_password` marks its result sensitive, so plans show `(sensitive value)`, but the value is still stored in the state file in plain text.

- **How to learn this:**
  - Anchor: Variables are inputs, locals are private intermediate values, outputs are what other code reads.
  - Inspect or break: Use `terraform console` to evaluate expressions and `terraform output`; pass a bad `-var` value to trigger a validation message.
  - Recall: Say the difference between variable, local and output, without notes.
  - Log: validation or type errors.
  - Next: Day 3 creates many resources from one value with `count` and `for_each`.

### Do
1. Write `iac/learn/02-values/` with three files: `variables.tf` (an `env` string that only allows `dev` or `prod`, a `teams` list of strings, a `length` number defaulting to 2), `main.tf` (the local and random providers, a `random_pet` named from `local.prefix`, a `random_password`, and a `local_file` that writes a summary), and `outputs.tf`.
2. Set values in `terraform.tfvars` (`env = "dev"`, `teams = ["web", "data"]`), then:
   ```bash
   cd ~/k8s-lab/iac/learn/02-values
   terraform init && terraform apply
   terraform output
   terraform output -raw db_password; echo
   ```
3. Try the precedence order: `TF_VAR_env=prod terraform plan` (tfvars wins, no change), then `terraform plan -var env=prod` (the command line wins: the pet name changes because the prefix changed).
4. Use `terraform console` to test expressions before you write them: `local.prefix`, `upper(var.env)`, `[for t in var.teams : "${local.prefix}-${t}"]`, `length(var.teams)`. Type `exit` to leave.
5. Break it on purpose: run `terraform plan -var env=staging` and read your validation message. Then set `length = "two"` in `terraform.tfvars` and read the type error. Put both back.
6. Commit: `cd ~/k8s-lab && git add iac && git commit -m "feat: terraform variables, locals and outputs"`.

:::details Stuck? Reference solution (write yours first)
```hcl iac/learn/02-values/variables.tf
variable "env" {
  type        = string
  description = "Environment name, used in every resource name."
  validation {
    condition     = contains(["dev", "prod"], var.env)
    error_message = "env must be dev or prod."
  }
}

variable "teams" {
  type    = list(string)
  default = []
}

variable "length" {
  type    = number
  default = 2
}
```
```hcl iac/learn/02-values/main.tf
terraform {
  required_version = ">= 1.6"
  required_providers {
    local  = { source = "hashicorp/local", version = "~> 2.5" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
}

locals {
  prefix = "lab-${var.env}"
}

resource "random_pet" "name" {
  prefix = local.prefix
  length = var.length
}

resource "random_password" "db" {
  length  = 24
  special = false
}

resource "local_file" "summary" {
  filename = "${path.module}/out/summary.txt"
  content  = "name=${random_pet.name.id}\nteams=${join(",", var.teams)}\n"
}
```
```hcl iac/learn/02-values/outputs.tf
output "name" {
  value = random_pet.name.id
}

output "team_prefixes" {
  value = [for t in var.teams : "${local.prefix}-${t}"]
}

output "db_password" {
  value     = random_password.db.result
  sensitive = true
}
```
:::

### Check yourself
- Which wins: `TF_VAR_env`, `terraform.tfvars` or `-var`?
- Why did changing `env` replace the `random_pet` but not the `random_password`?
- `db_password` is sensitive. Where can you still read it in plain text?

Docs: tfvars tflocals tfoutputs tfconsole tfrandom

## Day 3: count, for_each, for expressions and data sources
Goal: Create many similar resources safely, and read existing data into a configuration.

### Learn (25 min)
- `count = 3` makes a list of instances addressed `res[0]`, `res[1]`, `res[2]`. Remove the first item from the list that drives it and every later index shifts, so Terraform replaces them all.
- `for_each` takes a map or a set of strings and addresses instances by key: `res["web"]`. Removing one key touches only that instance. Use `for_each` whenever the items have names; keep `count` for "N identical things" or a 0/1 on-off switch.
- `for` expressions reshape data: `[for x in list : f(x)]` makes a list, `{for x in list : key => value}` makes a map, and an `if` clause filters.
- A **data source** reads something Terraform doesn't manage (a file, an existing namespace) and makes its attributes available. It's read during every plan.
- `terraform fmt` rewrites files into the canonical style and `terraform validate` checks syntax and references without touching any API. Run both before every commit.

- **How to learn this:**
  - Anchor: `for_each` keys become resource addresses, so they are stable; `count` indexes shift when you remove from the middle.
  - Inspect or break: Run `terraform state list` before and after removing an item from each style; test expressions in `terraform console`.
  - Recall: Explain why `for_each` is safer, without notes.
  - Log: plans that proposed unexpected destroys and why.
  - Next: Day 4 points the same ideas at lab-k3s with the kubernetes provider.

### Do
1. In `iac/learn/02-values`, add a `local_file` with `count = length(var.teams)` that writes one file per team, named from `var.teams[count.index]`. Apply it.
2. Change `teams` to drop the first entry and run `terraform plan`. Count how many files Terraform wants to replace. Don't apply.
3. Rewrite it with `for_each = toset(var.teams)` and `each.key`. Put `teams` back, apply (Terraform replaces the count instances with keyed ones), then drop the first team again and compare the plan.
4. Read your week 8 hosts file with a data source and turn it into a map with a `for` expression, then make one file per host:
   ```hcl iac/learn/02-values/hosts.tf
   data "local_file" "hosts" {
     filename = "${path.module}/../../../infra/hosts"
   }

   locals {
     # "192.168.122.11 cp1 cp.lab" becomes cp1 => 192.168.122.11
     hosts = {
       for line in compact(split("\n", data.local_file.hosts.content)) :
       split(" ", line)[1] => split(" ", line)[0]
     }
   }

   resource "local_file" "host" {
     for_each = local.hosts
     filename = "${path.module}/out/hosts/${each.key}.txt"
     content  = "${each.key} ${each.value}\n"
   }

   output "hosts" {
     value = local.hosts
   }
   ```
5. Break it on purpose: give the host file resource `count = 2` as well as `for_each`, and run `terraform validate`. Then misspell `data.local_file.hosts` as `data.local_file.host` and validate again. Fix both, run `terraform fmt -diff` and apply.
6. Commit: `cd ~/k8s-lab && git add iac && git commit -m "feat: for_each, count and a data source"`.

:::details Stuck? Reference solution for the team files (write yours first)
```hcl iac/learn/02-values/teams.tf
# Version 1: count. Dropping "web" from ["web", "data", "cache"] shifts
# every index, so Terraform replaces team[0] and team[1] and destroys team[2].
# resource "local_file" "team" {
#   count    = length(var.teams)
#   filename = "${path.module}/out/team-${var.teams[count.index]}.txt"
#   content  = "team ${var.teams[count.index]}\n"
# }

# Version 2: for_each. Dropping "web" destroys only team["web"].
resource "local_file" "team" {
  for_each = toset(var.teams)
  filename = "${path.module}/out/team-${each.key}.txt"
  content  = "team ${each.key}\n"
}
```
Going from version 1 to version 2 replaces every file once, because the addresses change from `team[0]` to `team["web"]`. Week 32 shows how a `moved` block avoids that.
:::

### Check yourself
- Why does removing the first list item hurt with `count` but not with `for_each`?
- When does Terraform read a data source, and can a data source create anything?
- What does `terraform validate` check, and what can't it catch?

Docs: tfcount tfforeach tffor tfdata tffmt tfvalidate

## Day 4: The kubernetes provider on lab-k3s
Goal: Manage a namespace and a ConfigMap on lab-k3s with Terraform, read existing objects with data sources, and see how Terraform reacts to changes made with kubectl.

### Learn (20 min)
- The kubernetes provider reads your kubeconfig. Set `config_path` and `config_context` explicitly, so a different current context can never point Terraform at the wrong cluster.
- Resources have versioned names (`kubernetes_namespace_v1`, `kubernetes_config_map_v1`); the unversioned names are deprecated. Most use `metadata` and `spec` blocks, and blocks are lists, so you reference `kubernetes_namespace_v1.demo.metadata[0].name`.
- Terraform only manages what's in its state. It doesn't see other objects in the namespace, and it notices changes only to attributes it tracks.
- One owner per object: lab-k3s apps belong to Argo CD since week 27. Keep Terraform to namespaces of its own (`tf-*` here), or the two tools will keep undoing each other.

- **How to learn this:**
  - Anchor: The provider is a client for an API. Terraform owns what it created and sees changes made behind its back at the next plan.
  - Inspect or break: Run `kubectl edit` on a managed ConfigMap, then `terraform plan` and `terraform state show <address>`.
  - Recall: Say the difference between a resource and a data source, without notes.
  - Log: each drift you caused and how the plan described it.
  - Next: Day 5 adds Helm releases, where the provider's view of the world ends.
- **Tutorial (optional):** [Manage Kubernetes resources with Terraform](https://developer.hashicorp.com/terraform/tutorials/kubernetes/kubernetes-provider). Go to: "Configure the provider", "Schedule a deployment" and "Schedule a Service". Why: it builds a Deployment and Service from scratch with the same provider, and uses the `_v1` resource names you use, but on a throwaway kind cluster rather than lab-k3s. About 20 min.

### Do
1. Write `iac/learn/03-lab-k3s/` with providers pinned to the current major versions and configured for lab-k3s:
   ```hcl iac/learn/03-lab-k3s/providers.tf
   terraform {
     required_version = ">= 1.6"
     required_providers {
       kubernetes = {
         source  = "hashicorp/kubernetes"
         version = "~> 3.0" # check the registry; pin what you tested
       }
       helm = {
         source  = "hashicorp/helm"
         version = "~> 3.0"
       }
     }
   }

   provider "kubernetes" {
     config_path    = var.kubeconfig
     config_context = var.context
   }

   provider "helm" {
     kubernetes = {
       config_path    = var.kubeconfig
       config_context = var.context
     }
   }
   ```
2. Add variables `kubeconfig` (default `~/.kube/config`), `context` (default `lab-k3s`) and `greeting`, then a namespace `tf-demo` and a ConfigMap `settings` in it, with labels from a local and one key loaded from a file with `file()`. Add a data source for the Traefik Service in `kube-system` and output its load balancer address.
3. Apply and check from both sides:
   ```bash
   cd ~/k8s-lab/iac/learn/03-lab-k3s
   mkdir -p files && printf 'mode=demo\nlevel=info\n' > files/app.properties
   terraform init && terraform apply
   kubectl -n tf-demo get configmap settings -o yaml
   terraform state list
   terraform output traefik_ip
   ```
4. Change `greeting` in `terraform.tfvars`, plan and apply: an in-place update (`~`), not a replacement.
5. Break it on purpose: `kubectl -n tf-demo patch configmap settings --type merge -p '{"data":{"GREETING":"changed by hand"}}'`, then `terraform plan` and see Terraform offer to revert it. Next add a key Terraform never set (`kubectl -n tf-demo patch configmap settings --type merge -p '{"data":{"EXTRA":"x"}}'`) and plan again. Finally run `terraform plan -var context=does-not-exist` and read the error. Apply to clean up the drift.
6. Commit: `cd ~/k8s-lab && git add iac && git commit -m "feat: terraform kubernetes provider on lab-k3s"`.

:::details Stuck? Reference solution (write yours first)
```hcl iac/learn/03-lab-k3s/main.tf
variable "kubeconfig" {
  type    = string
  default = "~/.kube/config"
}

variable "context" {
  type    = string
  default = "lab-k3s"
}

variable "greeting" {
  type    = string
  default = "hello"
}

locals {
  labels = {
    "app.kubernetes.io/managed-by" = "terraform"
    "lab.example/week"             = "31"
  }
}

resource "kubernetes_namespace_v1" "demo" {
  metadata {
    name   = "tf-demo"
    labels = local.labels
  }
}

resource "kubernetes_config_map_v1" "settings" {
  metadata {
    name      = "settings"
    namespace = kubernetes_namespace_v1.demo.metadata[0].name
    labels    = local.labels
  }
  data = {
    GREETING         = var.greeting
    "app.properties" = file("${path.module}/files/app.properties")
  }
}

data "kubernetes_service_v1" "traefik" {
  metadata {
    name      = "traefik"
    namespace = "kube-system"
  }
}

output "traefik_ip" {
  value = try(data.kubernetes_service_v1.traefik.status[0].load_balancer[0].ingress[0].ip, "none")
}
```
The `EXTRA` key shows up as a change too, because the provider owns the whole `data` map of this ConfigMap. Objects Terraform didn't create, such as a second ConfigMap made with kubectl, never appear in a plan.
:::

### Check yourself
- Why set `config_context` in the provider instead of relying on the current context?
- Which kubectl change did Terraform want to revert, and which change would it never notice?
- Why must Terraform and Argo CD never manage the same object?

Docs: tfk8sprov tfprov tfreqprov tfversions

## Day 5: The helm provider
Goal: Install, upgrade and remove a Helm release with Terraform, and learn where the helm provider's view of the world ends.

### Learn (20 min)
- `helm_release` installs a chart like `helm install` does, and records the release in the cluster as usual, so `helm list` and `helm history` still work. Terraform's state records the chart, version and values you asked for.
- Version 3 of the helm provider changed its syntax: `kubernetes = { ... }` and `set = [ { name, value } ]` are attributes now, where version 2 used blocks. Older blog posts show the old form; follow the docs for the version you pin.
- Pass values with `values = [yamlencode({...})]` for structured data and `set` for single keys. Pin `version` so a new chart release never arrives without a plan.
- The provider compares the release's chart, version and values. With its default settings it doesn't diff the live Deployment, so `kubectl scale` goes unnoticed. That's one reason apps are better left to Argo CD, whose self-heal watches the live objects.

- **How to learn this:**
  - Anchor: A `helm_release` tracks the release and its inputs, not the objects inside the chart.
  - Inspect or break: Compare `terraform state show helm_release.<name>` with `helm list -A` and `helm get values`; change a value and read the plan.
  - Recall: Explain what Terraform can and cannot see inside a release.
  - Log: chart-version and values mistakes.
  - Next: Day 6 combines everything into one realistic configuration.

### Do
1. Find the current podinfo chart version (you added this repo in week 2):
   ```bash
   helm repo add podinfo https://stefanprodan.github.io/podinfo 2>/dev/null; helm repo update
   helm search repo podinfo/podinfo --versions | head -5
   ```
2. Add a `podinfo_version` variable and a `helm_release` for podinfo in `tf-demo`, with two replicas, a UI message and a CPU request. Set `podinfo_version` in `terraform.tfvars` to the version you picked.
3. Apply and check:
   ```bash
   cd ~/k8s-lab/iac/learn/03-lab-k3s
   terraform apply
   helm -n tf-demo list && helm -n tf-demo history podinfo
   kubectl -n tf-demo port-forward svc/podinfo 9898:9898 &
   sleep 2; curl -s localhost:9898 | jq .message; kill %1
   ```
4. Upgrade through Terraform: change `ui.message` and plan (an in-place update of `values`), apply, and check `helm history` shows a new revision.
5. Break it on purpose: set `podinfo_version` to `0.0.1` and apply; read the error. Put it back. Then `kubectl -n tf-demo scale deploy/podinfo --replicas=5` and run `terraform plan`: note whether Terraform sees it. Scale it back to 2 with kubectl.
6. Commit: `cd ~/k8s-lab && git add iac && git commit -m "feat: podinfo helm release managed by terraform"`.

:::details Stuck? Reference solution (write yours first)
```hcl iac/learn/03-lab-k3s/podinfo.tf
variable "podinfo_version" {
  type        = string
  description = "podinfo chart version, pinned. Check helm search repo podinfo/podinfo."
}

resource "helm_release" "podinfo" {
  name       = "podinfo"
  namespace  = kubernetes_namespace_v1.demo.metadata[0].name
  repository = "https://stefanprodan.github.io/podinfo"
  chart      = "podinfo"
  version    = var.podinfo_version

  values = [yamlencode({
    replicaCount = 2
    ui = {
      message = "Deployed by Terraform"
    }
  })]

  set = [
    {
      name  = "resources.requests.cpu"
      value = "50m"
    }
  ]
}
```
```hcl iac/learn/03-lab-k3s/terraform.tfvars
greeting        = "hello from week 31"
podinfo_version = "6.17.0" # replace with the version you picked
```
With default settings, `terraform plan` reports no changes after `kubectl scale`, because the release's values didn't change. The namespace reference makes Terraform create `tf-demo` before the release and destroy the release before the namespace.
:::

### Check yourself
- What does Terraform compare for a `helm_release`, and what does it ignore?
- Why pin the chart `version` instead of taking the latest?
- What changed between version 2 and version 3 of the helm provider syntax?

Docs: tfhelmprov tfhelmrel helmv3

## Day 6 (weekend): Team namespaces from one map, saved plans, rebuild
Goal: Build a small but realistic configuration that creates namespaces with quotas for several teams from one variable, apply it from a saved plan, and prove you can destroy and rebuild it. Allow about 3 hours.

### Learn (15 min)
- A map of objects is the usual shape for "many similar things with different settings": `map(object({ cpu = string, memory = string }))`. `for_each` over it gives you `each.key` and `each.value.cpu`.
- `terraform plan -out=tfplan` saves the exact plan; `terraform apply tfplan` applies that plan and nothing else, with no second prompt. CI pipelines and reviews use this so what was reviewed is what gets applied. A saved plan can contain sensitive values, so it's ignored by git.
- `terraform destroy` followed by `terraform apply` is the cheapest test that your code, not your memory, describes the system.

- **How to learn this:**
  - Anchor: A saved plan is a reviewed artefact: what was approved is exactly what applies.
  - Inspect or break: Run `terraform plan -out=tfplan`, `terraform show tfplan`, then change an input and try applying the stale plan.
  - Recall: Describe the full loop and why `-out` matters in team workflows.
  - Log: every surprise in the plan output.
  - Next: Week 32 explains state itself: the thing every plan reads.

### Do
1. Destroy the Day 4 and 5 objects (`terraform destroy` in `iac/learn/03-lab-k3s`) and check `tf-demo` is gone.
2. Write `iac/learn/04-teams/`: the same providers, a `teams` variable of type `map(object({ cpu = string, memory = string, pods = number }))`, and with `for_each` over it a namespace `team-<name>`, a `kubernetes_resource_quota_v1` and a ConfigMap `team-info` per team. Output a map of team to namespace name.
3. Use three teams in `terraform.tfvars` (`web`, `data`, `ml`) with different quotas. Plan to a file, read it, apply it:
   ```bash
   cd ~/k8s-lab/iac/learn/04-teams
   terraform init && terraform fmt && terraform validate
   terraform plan -out=tfplan
   terraform show tfplan | less
   terraform apply tfplan
   kubectl get ns -l app.kubernetes.io/managed-by=terraform
   kubectl describe quota -n team-ml
   ```
4. Change one team's quota and remove another, then plan: check that only those two teams' objects change.
5. Break it on purpose: try to use the saved plan twice (`terraform apply tfplan` again after applying it) and read the "stale plan" error. Then run a pod in `team-data` that asks for more CPU than its quota allows and read the quota error (`kubectl -n team-data run big --image=nginx --overrides='{"spec":{"containers":[{"name":"big","image":"nginx","resources":{"requests":{"cpu":"64"}}}]}}'`).
6. Destroy everything and rebuild it with one plan and apply. Time both. Write `notes/week-31.md`: the core loop, count versus for_each, what Terraform noticed and didn't notice on lab-k3s, and questions for next week.
7. Merge:
   ```bash
   cd ~/k8s-lab && git add . && git commit -m "feat: team namespaces with terraform, week 31 notes"
   git push -u origin phase-08/week-31-terraform
   gh pr create --fill --base main && gh pr checks --watch && gh pr merge --merge
   ```
   Leave the `team-*` namespaces running: week 32 moves their state to lab-k3s.

:::details Stuck? Reference solution (write yours first)
```hcl iac/learn/04-teams/main.tf
variable "teams" {
  type = map(object({
    cpu    = string
    memory = string
    pods   = number
  }))
}

locals {
  labels = { "app.kubernetes.io/managed-by" = "terraform" }
}

resource "kubernetes_namespace_v1" "team" {
  for_each = var.teams
  metadata {
    name   = "team-${each.key}"
    labels = merge(local.labels, { "lab.example/team" = each.key })
  }
}

resource "kubernetes_resource_quota_v1" "team" {
  for_each = var.teams
  metadata {
    name      = "quota"
    namespace = kubernetes_namespace_v1.team[each.key].metadata[0].name
  }
  spec {
    hard = {
      "requests.cpu"    = each.value.cpu
      "requests.memory" = each.value.memory
      pods              = each.value.pods
    }
  }
}

resource "kubernetes_config_map_v1" "info" {
  for_each = var.teams
  metadata {
    name      = "team-info"
    namespace = kubernetes_namespace_v1.team[each.key].metadata[0].name
  }
  data = {
    team = each.key
  }
}

output "namespaces" {
  value = { for k, ns in kubernetes_namespace_v1.team : k => ns.metadata[0].name }
}
```
```hcl iac/learn/04-teams/terraform.tfvars
teams = {
  web  = { cpu = "2", memory = "2Gi", pods = 20 }
  data = { cpu = "1", memory = "4Gi", pods = 10 }
  ml   = { cpu = "4", memory = "8Gi", pods = 10 }
}
```
Copy `providers.tf` from `03-lab-k3s` with the variable defaults. Deleting a namespace deletes everything in it, so Terraform's destroy of `team-ml` also removes pods you started there by hand.
:::

### Check yourself
- Why does `terraform apply tfplan` not ask for confirmation, and why is that safe?
- After changing one team's quota, how many resources did the plan touch?
- How long did a full destroy and rebuild take, and what would make it faster?

Docs: tfplan tfapply tfshow tfdestroy tfforeach
