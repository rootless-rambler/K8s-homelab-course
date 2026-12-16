---
week: 33
phase: 8
title: Terragrunt
short: Terragrunt
cluster: lab-k3s
branch: phase-08/week-33-terragrunt
summary: Install Terragrunt and use it to keep Terraform DRY. Put the backend in one `root.hcl` with `remote_state` and `generate`, make units that `include` it, pass outputs between units with `dependency` blocks and `mock_outputs`, point units at modules with `terraform { source = ... }`, and run whole environments with `terragrunt run --all`. Build a live/modules layout with dev and prod.
lede: Week 32 left you with a module and a backend block you'd have to copy into every configuration. Terragrunt removes the copying. You write the backend and provider settings once, describe each environment as a few small folders, and let Terragrunt run them in the right order. By Sunday, dev follows the module code on your branch while prod stays pinned to a git tag until you promote it.
links: tg tgterms tgroot tgcli
---
Terragrunt changed a lot in 2025: the CLI was redesigned (`terragrunt run --all` replaced `run-all`, flags lost their `--terragrunt-` prefix, environment variables moved from `TERRAGRUNT_` to `TG_`), and the root file is now `root.hcl` rather than a root `terragrunt.hcl`. Old blog posts show the old forms. Check the docs for the release you install, and run `terragrunt --help` when in doubt.

### What you'll have by Sunday
- Terragrunt installed and checked against the current release, using Terraform (or OpenTofu) underneath.
- `iac/live/` with `root.hcl`, shared includes in `_common/`, and `dev` and `prod` environments, each with a `namespace` and a `podinfo` unit, state on lab-k3s.
- `iac/modules/podinfo`, used from the local path by dev and from a git tag by prod, and one promotion from dev to prod.

## Day 1: Install Terragrunt and run one unit
Goal: Install the current Terragrunt release, learn its vocabulary, and run one unit that wraps your week 32 module.

### Learn (25 min)
- Terragrunt is a thin orchestrator around `tofu` or `terraform`. It adds what plain Terraform can't express: one backend definition for many configurations, generated provider files, outputs passed between configurations, and runs across many folders in dependency order.
- Vocabulary: a **unit** is a folder with a `terragrunt.hcl`, one Terraform root module with its own state. A **stack** is a group of units, usually a folder of them. The **root configuration** (`root.hcl`) holds what every unit shares.
- `terraform { source = "..." }` tells Terragrunt which module to run. Terragrunt copies the module and the unit into `.terragrunt-cache/`, writes any generated files there, sets `inputs` as `TF_VAR_` variables, and runs `init` for you when it's needed (auto-init).
- Which binary: Terragrunt runs `tofu` if it's on your `PATH`, otherwise `terraform`. If you have both and want Terraform, set `TG_TF_PATH=terraform`.

- **How to learn this:**
  - Anchor: A unit is a folder with a `terragrunt.hcl`, one Terraform root module with its own state. Terragrunt wraps Terraform; it does not replace it.
  - Inspect or break: Run `terragrunt --version`, `terragrunt plan` and `terragrunt render`; look inside `.terragrunt-cache`.
  - Recall: Define unit, stack and root configuration, without notes.
  - Log: CLI-version surprises and old-docs forms.
  - Next: Day 2 moves shared settings into `root.hcl`.
- **Tutorial (optional):** [Quick Start](https://terragrunt.gruntwork.io/docs/getting-started/quick-start/). Go to: "Add terragrunt.hcl to your project". Why: it shows the smallest possible adoption (an empty `terragrunt.hcl`, with auto-init), a useful contrast with the day's first unit. About 10 min.

### Do
1. Start the branch and install the latest release binary after checking its checksum (the docs also offer an install script):
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-08/week-33-terragrunt
   TG_VERSION=$(curl -s https://api.github.com/repos/gruntwork-io/terragrunt/releases/latest | jq -r .tag_name)
   echo "$TG_VERSION"          # read its release notes before you rely on it
   cd /tmp
   curl -sSLO https://github.com/gruntwork-io/terragrunt/releases/download/${TG_VERSION}/terragrunt_linux_amd64
   curl -sSLO https://github.com/gruntwork-io/terragrunt/releases/download/${TG_VERSION}/SHA256SUMS
   grep ' terragrunt_linux_amd64$' SHA256SUMS | sha256sum -c -
   install -m 0755 terragrunt_linux_amd64 ~/.local/bin/terragrunt
   terragrunt --version
   ```
   If OpenTofu is installed too and you want Terraform: `echo 'export TG_TF_PATH=terraform' >> ~/.bashrc && source ~/.bashrc`.
2. Make the first unit. It generates its own provider file for now and keeps local state:
   ```hcl iac/live/dev/namespace/terragrunt.hcl
   terraform {
     source = "${get_repo_root()}/iac/modules/app-namespace"
   }

   generate "provider" {
     path      = "provider.tf"
     if_exists = "overwrite_terragrunt"
     contents  = <<-EOF
       provider "kubernetes" {
         config_path    = "~/.kube/config"
         config_context = "lab-k3s"
       }
     EOF
   }

   inputs = {
     name   = "dev-podinfo"
     labels = { "lab.example/env" = "dev" }
     quota  = { cpu = "1", memory = "1Gi", pods = 10 }
   }
   ```
3. Run it and look at what Terragrunt built:
   ```bash
   cd ~/k8s-lab/iac/live/dev/namespace
   terragrunt plan            # auto-init runs first
   terragrunt apply
   find .terragrunt-cache -maxdepth 3 -name '*.tf' | head
   cat $(find .terragrunt-cache -name provider.tf | head -1)
   kubectl get ns dev-podinfo --show-labels
   ```
4. Run any other Terraform command through Terragrunt: `terragrunt output`, `terragrunt state list`, and for commands without a shortcut, `terragrunt run -- providers`.
5. Break it on purpose: delete the `name` input and run `terragrunt hcl validate --inputs`, then `terragrunt plan`; compare the two errors. Put it back, then `terragrunt destroy` (tomorrow the unit gets remote state from scratch).
6. Commit: `cd ~/k8s-lab && git add iac && git status --short && git commit -m "feat: first terragrunt unit"`. Check that `.terragrunt-cache/` isn't staged (week 31's `.gitignore` covers it).

:::details Stuck? What you should see
`terragrunt plan` prints Terraform's own output, prefixed by Terragrunt's log lines, and the plan is `2 to add`: the namespace and its quota (the module skips the ConfigMap because `config` is empty). The cache holds a copy of the module plus `provider.tf`. With the `name` input missing, `hcl validate --inputs` reports the missing required variable before anything runs, while `plan` fails inside Terraform with `No value for required variable`.
:::

### Check yourself
- What is a unit, and how is it different from a module?
- Where does Terragrunt run Terraform, and what does it put there?
- Which binary does your Terragrunt run, and how would you switch it?

Docs: tginstall tgterms tgtf tggen tgrel

## Day 2: root.hcl, include, remote_state and generate
Goal: Move the backend and provider settings into shared files that every unit includes, with state on lab-k3s.

### Learn (25 min)
- `root.hcl` sits at the top of `iac/live/`. Units pull it in with `include "root" { path = find_in_parent_folders("root.hcl") }`. Older guides name this file `terragrunt.hcl`; that's deprecated, because Terragrunt then can't tell the root file from a unit.
- `remote_state` with a `generate` attribute writes a `backend.tf` into each unit's working directory. Unlike a plain backend block, it can use functions: `path_relative_to_include()` returns the unit's path relative to `root.hcl` (`dev/namespace`), which makes a unique state name per unit.
- A unit can include several files. `_common/k8s-providers.hcl` with a `generate "providers"` block gives every Kubernetes unit the same provider configuration. `expose = true` on an include makes its locals readable as `include.root.locals.NAME`.
- Per-environment settings go in `env.hcl` in each environment folder, read with `read_terragrunt_config(find_in_parent_folders("env.hcl"))`.

- **How to learn this:**
  - Anchor: `root.hcl` holds what every unit shares; `include` brings it in; `generate` writes files so modules stay clean.
  - Inspect or break: Use `terragrunt render` and `terragrunt info print` to see the merged config; read the generated `backend.tf`.
  - Recall: Say what `find_in_parent_folders("root.hcl")` finds, without notes.
  - Log: include-path and generate mistakes.
  - Next: Day 3 connects units with `dependency` blocks.
- **Tutorial (optional):** [Overview](https://terragrunt.gruntwork.io/docs/getting-started/overview/). Go to: "The include block" and "Building out the stack". Why: it is the current official walk-through of `include` with `root.hcl` and `find_in_parent_folders`, built up step by step with `run --all`. About 20 min.

### Do
1. Write the shared files:
   ```hcl iac/live/root.hcl
   locals {
     env_vars = read_terragrunt_config(find_in_parent_folders("env.hcl"))
     env      = local.env_vars.locals.env
   }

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
   ```hcl iac/live/_common/k8s-providers.hcl
   generate "k8s_providers" {
     path      = "providers.tf"
     if_exists = "overwrite_terragrunt"
     contents  = <<-EOF
       provider "kubernetes" {
         config_path    = "~/.kube/config"
         config_context = "lab-k3s"
       }

       provider "helm" {
         kubernetes = {
           config_path    = "~/.kube/config"
           config_context = "lab-k3s"
         }
       }
     EOF
   }
   ```
   ```hcl iac/live/dev/env.hcl
   locals {
     env = "dev"
   }
   ```
2. Rewrite the unit to use them, and use the environment name instead of hard-coding it:
   ```hcl iac/live/dev/namespace/terragrunt.hcl
   include "root" {
     path   = find_in_parent_folders("root.hcl")
     expose = true
   }

   include "k8s" {
     path = "${get_repo_root()}/iac/live/_common/k8s-providers.hcl"
   }

   terraform {
     source = "${get_repo_root()}/iac/modules/app-namespace"
   }

   inputs = {
     name   = "${include.root.locals.env}-podinfo"
     labels = { "lab.example/env" = include.root.locals.env }
     quota  = { cpu = "1", memory = "1Gi", pods = 10 }
   }
   ```
3. Apply and find the state:
   ```bash
   cd ~/k8s-lab/iac/live/dev/namespace
   rm -rf .terragrunt-cache terraform.tfstate*
   terragrunt apply
   kubectl -n tfstate get secret tfstate-default-dev-namespace
   cat $(find .terragrunt-cache -name backend.tf | head -1)
   terragrunt render | head -40        # the merged configuration
   ```
4. Format the HCL the way Terragrunt expects: `cd ~/k8s-lab/iac/live && terragrunt hcl fmt --diff`, then `terragrunt hcl fmt`.
5. Break it on purpose: change `secret_suffix` to `path_relative_to_include()` without the `replace`, and run `terragrunt plan` in the unit; read the error about the Secret name (`dev/namespace` isn't a valid Kubernetes name). Put the `replace` back. Then rename `root.hcl` to `terragrunt.hcl`, change the include to `find_in_parent_folders()`, run `terragrunt plan` and read the deprecation warning. Rename it back.
6. Commit: `cd ~/k8s-lab && git add iac && git commit -m "feat: terragrunt root.hcl with kubernetes remote state"`.

:::details Stuck? Why the files look like this
`find_in_parent_folders("root.hcl")` names the file explicitly; the no-argument form looks for `terragrunt.hcl`, which is the deprecated layout. The provider block lives in a generated file rather than in the module, because a reusable module must not configure providers (week 32). The `env` local is read by `root.hcl` and exposed to units, so an environment's name is written exactly once, in its `env.hcl`. If `terragrunt render` isn't available in your version, `terragrunt info print` and `--inputs-debug` show similar information.
:::

### Check yourself
- What does `path_relative_to_include()` return in `dev/namespace`, and why wrap it in `replace`?
- Why is the root file called `root.hcl` now?
- What does `expose = true` on an include give you?

Docs: tgroot tgremote tginclude tgincludes tgfuncs tgfmt

## Day 3: dependency blocks, mock outputs and run --all
Goal: Add a second unit that consumes the first unit's outputs, and run the whole environment in order with `terragrunt run --all`.

### Learn (25 min)
- A `dependency "namespace" { config_path = "../namespace" }` block reads the other unit's outputs as `dependency.namespace.outputs.name`, and makes `run --all` run that unit first.
- Before the other unit has been applied there are no outputs, so a plan of the dependent unit would fail. `mock_outputs` supplies stand-in values, and `mock_outputs_allowed_terraform_commands = ["validate", "plan"]` makes sure they can never reach an `apply`.
- `terragrunt run --all -- plan` runs `plan` in every unit below the current folder; `run --all -- apply` applies them in dependency order and adds `-auto-approve` to each unit, because the units share one terminal. Read the `run --all` plan before you apply. `run --all -- destroy` goes in reverse order.
- `terragrunt list --dag --tree` and `terragrunt dag graph` show the order without running anything.

- **How to learn this:**
  - Anchor: A `dependency` block is a typed link: output of one unit becomes input of another, and sets the run order.
  - Inspect or break: Run `terragrunt list --dag --tree`, `terragrunt dag graph` and `terragrunt output` in the upstream unit.
  - Recall: Explain `mock_outputs` and when they are allowed.
  - Log: ordering and mock-output mistakes.
  - Next: Day 4 removes copy-paste between environments.
- **Tutorial (optional):** [Overview](https://terragrunt.gruntwork.io/docs/getting-started/overview/). Go to: "The dependency block", "The Directed Acyclic Graph (DAG)" and "Mock outputs". Why: it draws the dependency graph for a small stack and shows mock outputs failing and working, in the current `run --all` syntax. About 15 min.

### Do
1. Write `iac/modules/podinfo`: inputs `namespace`, `chart_version`, `replicas` (default 1) and `message`; one `helm_release` like week 31's; outputs `release` and `namespace`. Commit it.
2. Add the unit:
   ```hcl iac/live/dev/podinfo/terragrunt.hcl
   include "root" {
     path   = find_in_parent_folders("root.hcl")
     expose = true
   }

   include "k8s" {
     path = "${get_repo_root()}/iac/live/_common/k8s-providers.hcl"
   }

   terraform {
     source = "${get_repo_root()}/iac/modules/podinfo"
   }

   dependency "namespace" {
     config_path = "../namespace"
     mock_outputs = {
       name = "mock-namespace"
     }
     mock_outputs_allowed_terraform_commands = ["validate", "plan"]
   }

   inputs = {
     namespace     = dependency.namespace.outputs.name
     chart_version = "6.17.0" # pin the version you tested in week 31
     replicas      = 1
     message       = "podinfo in ${include.root.locals.env}"
   }
   ```
3. Look at the order, then run the environment:
   ```bash
   cd ~/k8s-lab/iac/live/dev
   terragrunt list --dag --tree
   terragrunt run --all -- plan
   terragrunt run --all -- apply
   helm -n dev-podinfo list
   kubectl -n tfstate get secret | grep dev-
   ```
4. Copy `dev/` to `prod/` (set `env = "prod"` in `prod/env.hcl`, `replicas = 2`). Without applying anything, run `terragrunt run --all -- plan` in `prod/` and find the mock namespace in the podinfo plan.
5. Break it on purpose: in `prod/podinfo`, delete the `mock_outputs` lines and run `terragrunt run --all -- plan` in `prod/` again; read the error. Put them back. Then run `terragrunt apply` in `prod/podinfo` alone, before `prod/namespace` exists, and read why the mock isn't allowed there.
6. Commit: `cd ~/k8s-lab && git add iac && git commit -m "feat: podinfo unit with a dependency, dev and prod"`.

:::details Stuck? Reference solution for the podinfo module (write yours first)
```hcl iac/modules/podinfo/main.tf
terraform {
  required_version = ">= 1.6"
  required_providers {
    helm = {
      source  = "hashicorp/helm"
      version = ">= 3.0"
    }
  }
}

variable "namespace" {
  type = string
}

variable "chart_version" {
  type = string
}

variable "replicas" {
  type    = number
  default = 1
}

variable "message" {
  type    = string
  default = "hello"
}

resource "helm_release" "this" {
  name       = "podinfo"
  namespace  = var.namespace
  repository = "https://stefanprodan.github.io/podinfo"
  chart      = "podinfo"
  version    = var.chart_version
  values = [yamlencode({
    replicaCount = var.replicas
    ui           = { message = var.message }
  })]
}

output "release" {
  value = helm_release.this.name
}

output "namespace" {
  value = helm_release.this.namespace
}
```
Split it into `main.tf`, `variables.tf` and `outputs.tf` if you prefer the standard layout. In prod, the podinfo plan before any apply shows `namespace = "mock-namespace"`. Without mocks, Terragrunt stops with an error saying the dependency has no outputs; with `mock_outputs_allowed_terraform_commands` set, `apply` refuses to use the mocks.
:::

### Check yourself
- Why must `mock_outputs` never be used by `apply`?
- In which order did `run --all -- apply` run the two units, and how did Terragrunt know?
- What's different about approving a `run --all -- apply` compared with a single `terragrunt apply`?

Docs: tgdep tgrun tglist tgdag tgimplicit

## Day 4: DRY environments and modules from git refs
Goal: Remove the copy-paste between dev and prod with a shared unit include, and pin prod to tagged module versions while dev follows your working copy.

### Learn (20 min)
- The units in `dev/` and `prod/` are now almost identical. Move the common part (source, dependency, default inputs) into `_common/podinfo.hcl`; each environment's unit includes it and sets only what differs. Included `inputs` are merged with the unit's own, the unit winning on conflicts.
- A git source in Terragrunt looks like a Terraform module source: `git::ssh://git@github.com/USER/k8s-lab.git//iac/modules/podinfo?ref=podinfo-v0.1.0`. Terragrunt downloads the whole repository (the part before `//`), so modules that refer to each other by relative path keep working.
- The usual pattern: dev uses the local path (or `main`) so changes show up at once; prod pins a tag. Promoting a change to prod is a one-line pull request that bumps the `ref`.
- `--source-update` makes Terragrunt download a git source again, and `--source` points a unit at a local checkout for one run while you debug.

- **How to learn this:**
  - Anchor: DRY means the environment folder only holds what differs. Prod pins module tags; dev follows your working copy.
  - Inspect or break: Compare `terragrunt render` output for dev and prod.
  - Recall: Say what differs between dev and prod, and where each difference lives.
  - Log: duplicated settings you missed.
  - Next: Day 5 controls which units a run touches.
- **Tutorial (optional):** [Units](https://terragrunt.gruntwork.io/docs/features/units/). Go to: "Remote OpenTofu/Terraform modules" and "Immutable modules and atomic deployments". Why: it explains why pinned git refs give atomic, repeatable deployments, which is the reason behind pinning prod to a tag. About 10 min.

### Do
1. Write `_common/podinfo.hcl` with the `terraform` source, the `dependency` block and the shared inputs, and shrink both environment units to their includes (`root`, `k8s`, `podinfo`) plus their own inputs (`replicas`, and for prod a pinned source).
2. Tag the modules and push the tags:
   ```bash
   cd ~/k8s-lab && git push -u origin phase-08/week-33-terragrunt
   git tag -a podinfo-v0.1.0 -m "podinfo module v0.1.0" && git push origin podinfo-v0.1.0
   ```
   Prod's namespace unit uses `app-namespace-v0.2.0` from week 32.
3. Pin prod to the tags with a `terraform` block in each prod unit (it overrides the source from the include):
   ```hcl iac/live/prod/podinfo/terragrunt.hcl
   include "root" {
     path   = find_in_parent_folders("root.hcl")
     expose = true
   }

   include "k8s" {
     path = "${get_repo_root()}/iac/live/_common/k8s-providers.hcl"
   }

   include "podinfo" {
     path = "${get_repo_root()}/iac/live/_common/podinfo.hcl"
   }

   terraform {
     source = "git::ssh://git@github.com/YOUR-USER/k8s-lab.git//iac/modules/podinfo?ref=podinfo-v0.1.0"
   }

   inputs = {
     replicas = 2
   }
   ```
4. Plan both environments from the top and apply prod:
   ```bash
   cd ~/k8s-lab/iac/live
   terragrunt run --all -- plan       # dev: no changes; prod: create
   cd prod && terragrunt run --all -- apply
   helm -n prod-podinfo get values podinfo
   ```
5. Break it on purpose: set prod's ref to `podinfo-v9.9.9` and run `terragrunt plan` in `prod/podinfo`; read the download error. Then drop the `//` from the source (`k8s-lab.git/iac/modules/podinfo`) and read that error too. Put the correct source back.
6. Commit: `cd ~/k8s-lab && git add iac && git commit -m "refactor: shared podinfo include, prod pinned to tags"`.

:::details Stuck? Reference solution (write yours first)
```hcl iac/live/_common/podinfo.hcl
terraform {
  source = "${get_repo_root()}/iac/modules/podinfo"
}

dependency "namespace" {
  config_path = "${get_original_terragrunt_dir()}/../namespace"
  mock_outputs = {
    name = "mock-namespace"
  }
  mock_outputs_allowed_terraform_commands = ["validate", "plan"]
}

inputs = {
  namespace     = dependency.namespace.outputs.name
  chart_version = "6.17.0"
  message       = "podinfo, managed by terragrunt"
}
```
```hcl iac/live/dev/podinfo/terragrunt.hcl
include "root" {
  path   = find_in_parent_folders("root.hcl")
  expose = true
}

include "k8s" {
  path = "${get_repo_root()}/iac/live/_common/k8s-providers.hcl"
}

include "podinfo" {
  path = "${get_repo_root()}/iac/live/_common/podinfo.hcl"
}

inputs = {
  replicas = 1
}
```
Each unit lists its includes itself, because an included file can't include another one. `get_original_terragrunt_dir()` returns the directory of the unit that started the evaluation, so the relative `../namespace` path is resolved from the unit and not from `_common/`. The prod namespace unit gets the same treatment with `app-namespace-v0.2.0`.
:::

### Check yourself
- What part of a unit lives in `_common/`, and what stays in the environment folder?
- How do you promote a module change from dev to prod?
- Why does the `//` in a git source matter?

Docs: tgincludes tgtf tfmodsrc tgfuncs

## Day 5: run --all in practice, filters, hooks and the new CLI
Goal: Control which units a `run --all` touches, add a hook, and recognise the old CLI forms so you can translate older docs.

### Learn (20 min)
- `run --all` works on every unit under the current folder. `--filter` narrows it with a small query language: a path glob (`'./prod/**'`), a name, or negation (`'!./prod/**'`). Older flags such as `--queue-include-dir` still work as aliases in many versions but are on their way out.
- `--parallelism N` limits how many units run at once; `--non-interactive` (or `TG_NON_INTERACTIVE=true`) answers prompts for CI.
- Hooks run commands around Terraform: `before_hook` and `after_hook` inside the `terraform` block, with `commands` (which Terraform commands trigger them), `execute` (the command) and `run_on_error`.
- Translating old docs: `run-all plan` is now `run --all -- plan`; `--terragrunt-non-interactive` is `--non-interactive`; `hclfmt` is `hcl fmt`; `graph-dependencies` is `dag graph`; `TERRAGRUNT_` environment variables are `TG_`.

- **How to learn this:**
  - Anchor: `run --all` is the stack-level command; `--filter` narrows it; hooks run around Terraform. Old flags are renamed.
  - Inspect or break: Run `terragrunt run --all --filter './prod/**' -- plan` and its negation; try an old flag to read the message.
  - Recall: Translate `run-all apply --terragrunt-non-interactive` into the current CLI without notes.
  - Log: old-doc forms and their new equivalents.
  - Next: Day 6 promotes a change from dev to prod.
- **Tutorial (optional):** [CLI Redesign](https://terragrunt.gruntwork.io/docs/migrate/cli-redesign/). Go to: "Migration guide" and "CLI Flag Migration Table". Why: it is the official old-to-new mapping (`run-all` to `run --all`, dropped `terragrunt-` flag prefixes), useful when you meet an older blog post. About 10 min.

### Do
1. From `iac/live`, plan only prod, then everything except prod:
   ```bash
   cd ~/k8s-lab/iac/live
   terragrunt run --all --filter './prod/**' -- plan
   terragrunt run --all --filter '!./prod/**' -- plan
   terragrunt run --all --parallelism 1 -- plan
   ```
2. Add an `after_hook` to `_common/podinfo.hcl` that runs `helm -n <namespace> status podinfo` after `apply`, and apply dev to see its output in the log. (Hooks run in the unit's working directory; use the namespace input.)
3. See the outputs of a whole environment at once: `cd dev && terragrunt run --all -- output`, and note how Terragrunt labels each unit's lines in the log.
4. Draw the graph: `cd ~/k8s-lab/iac/live && terragrunt dag graph > notes/week-33-dag.dot`, and render it if you have Graphviz (`dot -Tsvg notes/week-33-dag.dot > notes/week-33-dag.svg`).
5. Break it on purpose: run `terragrunt run-all plan` and `terragrunt plan --terragrunt-non-interactive`, and record what your version says (a deprecation warning or an error). Then make the hook fail (`execute = ["false"]`) and apply dev; see how the failure is reported. Fix the hook.
6. Commit: `cd ~/k8s-lab && git add iac notes && git commit -m "feat: terragrunt hooks and filters"`.

:::details Stuck? Reference solution for the hook (write yours first)
```hcl
terraform {
  source = "${get_repo_root()}/iac/modules/podinfo"

  after_hook "helm_status" {
    commands     = ["apply"]
    execute      = ["helm", "--kube-context", "lab-k3s", "-n", "${local.env}-podinfo", "status", "podinfo"]
    run_on_error = false
  }
}

locals {
  env = read_terragrunt_config(find_in_parent_folders("env.hcl")).locals.env
}
```
Dependency outputs aren't available inside hook arguments in every version, so the hook builds the namespace from the environment name, which follows the same `<env>-podinfo` rule as the namespace unit. Prod sets its own `terraform` block for the pinned source. Check with `terragrunt render` in `prod/podinfo` whether the hook survived the merge in your version, and repeat it in the prod unit if it didn't.
:::

### Check yourself
- How would you plan only the prod environment from `iac/live`?
- What does a hook run, where, and when?
- How would you translate `terragrunt run-all apply --terragrunt-non-interactive` into today's CLI?

Docs: tgrun tgfilter tghooks tgcli tgstrict

## Day 6 (weekend): Promote a change and rebuild both environments
Goal: Ship a module change through dev to prod with a tag bump, then destroy and rebuild both environments with `run --all`. Allow about 3 hours.

### Learn (15 min)
- A promotion is two commits: change the module (dev picks it up at once through the local path) and, once dev looks right, bump prod's `ref` to a new tag. The prod pull request is one line and easy to review.
- Destroying and rebuilding with `run --all` tests the dependency graph as well as the code: if an output is missing or a mock leaks, it shows up here.
- Terragrunt also has explicit stacks (`terragrunt.stack.hcl`) that generate units from a catalog. This course keeps plain folders of units; read the stacks docs to see when generation pays off.

- **How to learn this:**
  - Anchor: A change moves by tag: dev proves it, prod adopts it by bumping a ref.
  - Inspect or break: Run `terragrunt run --all -- plan`; destroy and rebuild both environments.
  - Recall: Describe the promotion path, without notes.
  - Log: everything that was not idempotent.
  - Next: Week 34 uses the whole toolchain to build lab-iac.
- **Tutorial (optional):** [Stacks](https://terragrunt.gruntwork.io/docs/features/stacks/). Go to: "Choosing Between Implicit and Explicit Stacks". Why: it sets out when explicit stacks (`terragrunt.stack.hcl`) beat the plain folders of units that this course uses. About 5 min.

### Do
1. Change the podinfo module: add a `color` input mapped to the chart's `ui.color` value, default `"#34577c"`. Update its README changelog, commit, and see dev change: `cd ~/k8s-lab/iac/live/dev && terragrunt run --all -- plan`, then apply and check the page with a port-forward.
2. Tag `podinfo-v0.2.0`, push the tag, bump prod's ref, and plan prod: only the podinfo release should change. Apply it.
3. Destroy and rebuild both environments, timing each step:
   ```bash
   cd ~/k8s-lab/iac/live
   time terragrunt run --all -- destroy
   kubectl -n tfstate get secret | grep -E 'dev-|prod-'   # state Secrets stay, now empty of resources
   time terragrunt run --all -- apply
   terragrunt run --all -- plan                            # every unit: No changes
   ```
4. Write `iac/live/README.md`: the layout, how to add a unit, how state is named, how to promote, and the commands above.
5. Break it on purpose: in a scratch commit, create a dependency cycle (make `dev/namespace` depend on `dev/podinfo`) and run `terragrunt run --all -- plan` in `dev/`; read the cycle error. Drop the commit with `git reset --hard HEAD~1`.
6. Write `notes/week-33.md` (what Terragrunt adds, the 2025 CLI changes, how you'd explain dev/prod promotion), then merge:
   ```bash
   cd ~/k8s-lab && git add . && git commit -m "feat: podinfo v0.2.0 promoted to prod, terragrunt readme"
   git push && gh pr create --fill --base main && gh pr checks --watch && gh pr merge --merge
   ```

:::details Stuck? Reference solution for the `color` input (write yours first)
```hcl
variable "color" {
  type    = string
  default = "#34577c"
}

resource "helm_release" "this" {
  # ... as before
  values = [yamlencode({
    replicaCount = var.replicas
    ui = {
      message = var.message
      color   = var.color
    }
  })]
}
```
The prod plan after the ref bump shows an in-place update of `helm_release.this` with the new `values`, and nothing for the namespace unit. Destroy leaves the state Secrets behind with an empty resource list, which is why the rebuild can reuse the same names. Delete a unit's Secret only when you remove the unit for good.
:::

### Check yourself
- Which commit changed dev, and which changed prod?
- After the rebuild, did every unit's plan show no changes? If not, why?
- When would explicit stacks be worth adopting over plain folders?

Docs: tgstacks tgexample tgrun gtag
