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

Each day has the same shape as before: **Learn** (read it first), **Do** (steps with what you should see), **Check yourself**. If a day needs you to read something on another website, a box at the top of that day says so in bold.

### What you'll have by Sunday
- Terragrunt installed and checked against the current release, using Terraform (or OpenTofu) underneath.
- `iac/live/` with `root.hcl`, shared includes in `_common/`, and `dev` and `prod` environments, each with a `namespace` and a `podinfo` unit, state on lab-k3s.
- `iac/modules/podinfo`, used from the local path by dev and from a git tag by prod, and one promotion from dev to prod.

## Day 1: Install Terragrunt and run one unit
Goal: Install the current Terragrunt release, learn its vocabulary, and run one unit that wraps your week 32 module.

:::note
**Outside reading needed today: the release notes of the Terragrunt version you install** (on its GitHub releases page, linked from step 1). Skim the newest release and the "breaking changes" or "deprecated" sections of the last few. Why: Terragrunt changes its command line more often than Terraform, and this page was written for the late-2025/2026 CLI. If a command here is rejected, the release notes tell you its new name. About 10 minutes.
:::

### Learn (25 min)

#### The problem: copy-paste that Terraform can't remove
Last week ended with two annoyances:
- Every folder you run Terraform in needs its own `backend "kubernetes" { ... }` block, and backend blocks can't use variables. Ten folders, ten nearly identical blocks, each with a hand-typed `secret_suffix`.
- Every folder also needs its own `provider "kubernetes" { ... }` block.

And next week's cluster is several folders (network, VMs, add-ons) that must run in order, with outputs from one fed into the next. Plain Terraform has no way to say "run these five folders, in this order, passing values between them".

#### Terragrunt is a stage manager
**Terragrunt** is a small program that runs `terraform` (or `tofu`) for you. It doesn't replace Terraform; Terraform still does all the planning and building. Think of a theatre: Terraform is the actor who performs each scene. Terragrunt is the stage manager with the clipboard. Before each scene it sets the props (writes the backend and provider files), hands the actor the script (the module) and their lines (the inputs), and calls the scenes in the right order. Where it breaks: a stage manager can improvise around a missing actor. Terragrunt can't. If Terraform fails in one unit, that unit fails.

#### Three words to learn today

```text Terragrunt vocabulary
iac/live/                      <- a "stack": a folder of units (more on Day 2)
  root.hcl                     <- the "root configuration": settings every unit shares (Day 2)
  dev/
    namespace/
      terragrunt.hcl           <- a "unit": one folder, one terragrunt.hcl,
                                  one Terraform run, one state
iac/modules/app-namespace/     <- the module the unit points at (your week 32 code)
```

- A **unit** is a folder with a `terragrunt.hcl` in it. Each unit is one Terraform run with its own state. It doesn't contain `.tf` files itself; it *points at* a module and supplies inputs.
- A **stack** is a group of units, usually just a folder of them.
- The **root configuration** is a file the units share (tomorrow).

#### What happens when you type `terragrunt plan`
1. Terragrunt reads `terragrunt.hcl` in the current folder.
2. It copies the module named in `terraform { source = ... }` into a hidden working folder, `.terragrunt-cache/`.
3. It writes any `generate` files (like `provider.tf`) into that copy.
4. It turns every entry in `inputs = { ... }` into an environment variable `TF_VAR_name=...`, which is how Terraform receives variable values.
5. If needed it runs `terraform init` there for you (**auto-init**), then runs `terraform plan`.

So the module stays clean and reusable, and the unit is a few lines of settings.

#### A unit, annotated

```hcl iac/live/dev/namespace/terragrunt.hcl, annotated
terraform {
  source = "${get_repo_root()}/iac/modules/app-namespace"   # which module to run; get_repo_root() = top of the git repo
}

generate "provider" {                 # write a file into the working copy before running
  path      = "provider.tf"           # the file name
  if_exists = "overwrite_terragrunt"  # overwrite it if Terragrunt made it before; refuse if a human made it
  contents  = <<-EOF                  # the file's text; <<-EOF ... EOF is a multi-line string
    provider "kubernetes" {
      config_path    = "~/.kube/config"
      config_context = "lab-k3s"
    }
  EOF
}

inputs = {                            # become TF_VAR_name, TF_VAR_labels, TF_VAR_quota
  name   = "dev-podinfo"
  labels = { "lab.example/env" = "dev" }
  quota  = { cpu = "1", memory = "1Gi", pods = 10 }
}
```

#### Which Terraform does it run?
Terragrunt runs `tofu` if it finds it on your `PATH`, otherwise `terraform`. If you have both and want Terraform, set `TG_TF_PATH=terraform`. `TG_` is the prefix for all Terragrunt environment variables now; old posts say `TERRAGRUNT_`.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Terragrunt | A wrapper that runs Terraform/OpenTofu in many folders, DRY |
| DRY | "Don't repeat yourself": write each setting once |
| Unit | A folder with `terragrunt.hcl`; one run, one state |
| Stack | A group of units |
| `.terragrunt-cache` | Hidden folder where Terragrunt assembles and runs the module |
| `generate` block | Writes a file into the working copy before Terraform runs |
| `inputs` | Values passed to the module's variables |
| Auto-init | Terragrunt runs `init` for you when needed |

### Do
1. **Start the branch and install Terragrunt, checking the download.** The binary is published on the project's GitHub releases page; the release notes are there too (your outside reading).
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-08/week-33-terragrunt
   TG_VERSION=$(curl -s https://api.github.com/repos/gruntwork-io/terragrunt/releases/latest | jq -r .tag_name)
   echo "$TG_VERSION"
   mkdir -p ~/.local/bin ~/tg-download && cd ~/tg-download
   curl -sSLO https://github.com/gruntwork-io/terragrunt/releases/download/${TG_VERSION}/terragrunt_linux_amd64
   curl -sSLO https://github.com/gruntwork-io/terragrunt/releases/download/${TG_VERSION}/SHA256SUMS
   grep ' terragrunt_linux_amd64$' SHA256SUMS | sha256sum -c -
   install -m 0755 terragrunt_linux_amd64 ~/.local/bin/terragrunt
   terragrunt --version
   ```
   You should see `terragrunt_linux_amd64: OK` from the checksum line, then something like `terragrunt version v0.9x.y` (or `v1.x` if 1.0 is out by the time you read this). If the checksum says `FAILED`, delete the file and download it again; never install a binary that fails the check. If `terragrunt: command not found`, `~/.local/bin` isn't on your `PATH`: log out and in, or add it yourself:
   ```bash
   echo 'export PATH=$HOME/.local/bin:$PATH' >> ~/.bashrc && source ~/.bashrc
   ```

   If OpenTofu is installed too and you want Terraform to be the one Terragrunt runs:
   ```bash
   echo 'export TG_TF_PATH=terraform' >> ~/.bashrc && source ~/.bashrc
   ```

2. **Write the first unit.** Type the annotated unit above into `iac/live/dev/namespace/terragrunt.hcl` (comments optional). It keeps local state for today; tomorrow it moves to lab-k3s.

3. **Run it and look behind the curtain.**
   ```bash
   cd ~/k8s-lab/iac/live/dev/namespace
   terragrunt plan
   ```
   You should see Terraform's own `Initializing...` output first (auto-init), then a normal plan ending in `Plan: 2 to add, 0 to change, 0 to destroy.`: the namespace and its quota. There's no ConfigMap because `config` is empty, so the module's `count` is 0. Lines from Terragrunt itself are prefixed with a time and level, such as `INFO`. Then:
   ```bash
   terragrunt apply                      # type yes
   find .terragrunt-cache -maxdepth 3 -name '*.tf' | head
   cat $(find .terragrunt-cache -name provider.tf | head -1)
   kubectl --context lab-k3s get ns dev-podinfo --show-labels
   ```
   The `find` shows a copy of your module files plus `provider.tf` deep inside the cache. That's where Terraform really ran. The namespace has `lab.example/env=dev` among its labels.

4. **Run other Terraform commands through it.**
   ```bash
   terragrunt output
   terragrunt state list
   terragrunt run -- providers
   ```
   Common commands (`plan`, `apply`, `output`, `state`, ...) work directly. For anything else, `terragrunt run -- <terraform command>` passes it through.

5. **Break it: a missing input.** Delete the `name = ...` line from `inputs` and run:
   ```bash
   terragrunt hcl validate --inputs
   terragrunt plan
   ```
   The first reports that the required variable `name` has no value, before Terraform runs at all. The second fails inside Terraform with `Error: No value for required variable`. What it teaches: Terragrunt can check inputs against a module's variables cheaply. (If your version rejects `--inputs`, see the options with `terragrunt hcl validate --help`.) Put the line back, then remove today's objects, since tomorrow the unit starts again with remote state:
   ```bash
   terragrunt destroy                    # type yes
   ```

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add iac && git status --short
   git commit -m "feat: first terragrunt unit"
   ```
   A `.terraform.lock.hcl` in the unit folder is expected: Terragrunt copies it out of the cache so you can commit it. Check the status list doesn't contain `.terragrunt-cache/` or a `terraform.tfstate`. If it does, add `.terragrunt-cache/` and `*.tfstate*` to `.gitignore`, untrack the offending path, and commit again:
   ```bash
   git rm -r --cached PATH_THAT_SHOULD_NOT_BE_THERE
   ```

### Check yourself

:::details What is a unit, and how is it different from a module?
A unit is a folder with a `terragrunt.hcl`: one Terraform run with one state, holding settings and inputs. A module is the reusable `.tf` code the unit points at with `terraform { source = ... }`.
:::

:::details Where does Terragrunt run Terraform, and what does it put there?
In a copy inside `.terragrunt-cache/`. It puts the module's files there, plus generated files such as `provider.tf`, and passes inputs as `TF_VAR_` environment variables.
:::

:::details Which binary does your Terragrunt run, and how would you switch it?
`tofu` if it's on the PATH, otherwise `terraform`. Set `TG_TF_PATH=terraform` (or `tofu`) to choose.
:::

:::details What does `if_exists = "overwrite_terragrunt"` protect you from?
It overwrites a file Terragrunt generated before, but refuses to overwrite a file of the same name that a human wrote.
:::

Docs: tginstall tgterms tgtf tggen tgrel

## Day 2: root.hcl, include, remote_state and generate
Goal: Move the backend and provider settings into shared files that every unit includes, with state on lab-k3s.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### The problem: yesterday's unit still repeats itself
Yesterday's unit wrote its own provider block and kept local state. A second unit would copy the provider block, and a remote backend would have to be typed into each one with a different `secret_suffix`. You want to write the backend and the providers **once**, and have every unit pick them up and get its own state name automatically.

#### The school letterhead
Think of a school. Every letter it sends has the same letterhead: logo, address, phone number. Nobody retypes it; each letter starts from the template and adds its own body. `root.hcl` is the letterhead. Each unit "includes" it and adds only its own part. Where it breaks: a letterhead is identical on every letter, but `root.hcl` can fill in *different* values per unit, such as a state name built from the unit's folder path.

#### How a unit finds the shared file

```text Finding root.hcl
iac/live/
  root.hcl                  <- found here (2 levels up), so search stops
  _common/k8s-providers.hcl
  dev/
    env.hcl                 <- also found by searching upwards
    namespace/
      terragrunt.hcl        <- search starts here and walks up the folders
```

`find_in_parent_folders("root.hcl")` starts in the unit's folder and walks up until it finds a file with that name, then returns its path. So the same line works in any unit at any depth. Older guides named the root file `terragrunt.hcl` and called `find_in_parent_folders()` with no argument. That's deprecated, because Terragrunt can't tell a root file called `terragrunt.hcl` from a unit.

#### remote_state: a backend block that can do maths
Remember the rule from week 32: backend blocks can't use variables. Terragrunt gets round it. Its `remote_state` block is evaluated *by Terragrunt*, which can use functions, and then it writes a plain `backend.tf` with the computed values into the unit's working copy. Terraform only ever sees literal values.

```hcl iac/live/root.hcl, annotated
locals {
  env_vars = read_terragrunt_config(find_in_parent_folders("env.hcl"))  # read dev/env.hcl or prod/env.hcl
  env      = local.env_vars.locals.env                                  # "dev" or "prod"
}

remote_state {
  backend = "kubernetes"
  generate = {
    path      = "backend.tf"                 # write the backend into a file of this name
    if_exists = "overwrite_terragrunt"
  }
  config = {
    secret_suffix  = replace(path_relative_to_include(), "/", "-")  # "dev/namespace" -> "dev-namespace"
    namespace      = "tfstate"
    config_path    = "~/.kube/config"
    config_context = "lab-k3s"
  }
}
```

`path_relative_to_include()` returns the unit's path relative to the file that included it: in `dev/namespace` that's `dev/namespace`. Every unit has a different path, so every unit gets a different Secret, `tfstate-default-dev-namespace`, without anyone typing a name. The `replace` swaps `/` for `-` because a Kubernetes object name can't contain a slash.

Note something subtle: functions like `find_in_parent_folders` inside an included file run *from the unit's folder*, not from where `root.hcl` sits. That's why the same `root.hcl` finds `dev/env.hcl` for dev units and `prod/env.hcl` for prod units.

#### More than one include
A unit can include several files, each with a label. `_common/k8s-providers.hcl` holds a `generate` block for the kubernetes and helm providers, so only Kubernetes units include it (next week's libvirt units won't). Adding `expose = true` to an include lets the unit read that file's locals as `include.<label>.locals.<name>`, for example `include.root.locals.env`.

#### Words you just met

| Word | Plain meaning |
|---|---|
| `root.hcl` | The shared settings file at the top of `iac/live/` |
| `include` block | Pulls another file's settings into this unit |
| `find_in_parent_folders()` | Walks up the folders to find a named file |
| `remote_state` | Terragrunt's backend setting; can use functions; writes `backend.tf` |
| `path_relative_to_include()` | The unit's path relative to the included file |
| `expose = true` | Lets the unit read the included file's locals |
| `env.hcl` | A per-environment file holding the environment's name |

### Do
1. **Write the shared files.** Type `root.hcl` from the annotated version, then these two:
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
   The helm provider uses `kubernetes = { ... }` with an equals sign because version 3 of that provider made it an attribute (week 31, Day 5).
   ```hcl iac/live/dev/env.hcl
   locals {
     env = "dev"
   }
   ```

2. **Rewrite the unit to use them.** The provider `generate` block moves out; the environment name comes from `env.hcl`:
   ```hcl iac/live/dev/namespace/terragrunt.hcl
   include "root" {
     path   = find_in_parent_folders("root.hcl")
     expose = true                                   # so we can read include.root.locals.env
   }

   include "k8s" {
     path = "${get_repo_root()}/iac/live/_common/k8s-providers.hcl"
   }

   terraform {
     source = "${get_repo_root()}/iac/modules/app-namespace"
   }

   inputs = {
     name   = "${include.root.locals.env}-podinfo"   # "dev-podinfo"
     labels = { "lab.example/env" = include.root.locals.env }
     quota  = { cpu = "1", memory = "1Gi", pods = 10 }
   }
   ```

3. **Apply and find the state.**
   ```bash
   cd ~/k8s-lab/iac/live/dev/namespace
   rm -rf .terragrunt-cache terraform.tfstate*     # start clean: no local state from Day 1
   terragrunt apply                                # type yes
   kubectl --context lab-k3s -n tfstate get secret tfstate-default-dev-namespace
   cat $(find .terragrunt-cache -name backend.tf | head -1)
   ```
   You should see the Secret listed, and a generated `backend.tf` containing literal values, roughly:
   ```text Expected output, roughly
   # Generated by Terragrunt. Sig: nIlQXj57tbuaRZEa
   terraform {
     backend "kubernetes" {
       config_context = "lab-k3s"
       config_path    = "~/.kube/config"
       namespace      = "tfstate"
       secret_suffix  = "dev-namespace"
     }
   }
   ```
   The `Sig:` comment is how `overwrite_terragrunt` recognises a file Terragrunt wrote. Now see the merged configuration, with every include folded in:
   ```bash
   terragrunt render | head -40
   ```
   You should see `inputs` with `name = "dev-podinfo"`, the `remote_state` block and both `generate` blocks in one place. If `render` isn't in your version, try this instead:
   ```bash
   terragrunt info print
   ```

4. **Format.**
   ```bash
   cd ~/k8s-lab/iac/live && terragrunt hcl fmt --diff
   terragrunt hcl fmt
   ```
   `--diff` shows what would change; the second command changes it. Like `terraform fmt`, it only fixes spacing.

5. **Break it twice.**
   First, in `root.hcl` change `secret_suffix` to just `path_relative_to_include()` (no `replace`) and plan in `dev/namespace`:
   ```bash
   cd ~/k8s-lab/iac/live/dev/namespace && terragrunt plan
   ```
   Terragrunt sees the backend changed and runs init, which fails with an error about an invalid Secret name, because `tfstate-default-dev/namespace` contains a slash. What it teaches: generated names must still be valid Kubernetes names. Put the `replace` back. If it complains the backend changed, run:
   ```bash
   terragrunt init -reconfigure
   ```

   Second, rename `root.hcl` to `terragrunt.hcl`, change the unit's include to `find_in_parent_folders()` with no argument, and plan again:
   ```bash
   terragrunt plan
   ```
   You should see a deprecation warning about using `terragrunt.hcl` as the root file (newer versions may refuse outright). Rename it back and restore the `"root.hcl"` argument.

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add iac && git commit -m "feat: terragrunt root.hcl with kubernetes remote state"
   ```

### Check yourself

:::details What does `path_relative_to_include()` return in `dev/namespace`, and why wrap it in `replace`?
It returns `dev/namespace`. The slash isn't allowed in a Kubernetes Secret name, so `replace` turns it into `dev-namespace`.
:::

:::details Why is the root file called `root.hcl` now?
If it were called `terragrunt.hcl`, Terragrunt couldn't tell it from a unit, and `run --all` would try to run it as one. A distinct name removes the confusion.
:::

:::details What does `expose = true` on an include give you?
Access to the included file's locals (and other values) as `include.<label>.locals.<name>`, such as `include.root.locals.env`.
:::

:::details How can `remote_state` use a function when a Terraform backend block can't?
Terragrunt evaluates it and writes a `backend.tf` with the computed literal values before Terraform runs. Terraform never sees the function.
:::

Docs: tgroot tgremote tginclude tgincludes tgfuncs tgfmt

## Day 3: dependency blocks, mock outputs and run --all
Goal: Add a second unit that consumes the first unit's outputs, and run the whole environment in order with `terragrunt run --all`.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### The problem: one unit needs another's answer
Next you'll add a `podinfo` unit that installs the chart *into the namespace the `namespace` unit created*. Two problems:
- The podinfo unit needs the namespace's name. You could type `dev-podinfo` again, but then the name lives in two places and drifts.
- The namespace must exist before podinfo installs into it. Running units by hand in the right order works for two units; next week there are three with real waits between them.

#### Relay runners
A `dependency` block is a relay race. The second runner can't start until the first one arrives and hands over the baton. The baton is the first unit's **outputs**. Terragrunt is the race official who knows the running order because each runner says who hands to them. Where it breaks: in a relay, runners always go in a single line. Terragrunt can run units *in parallel* when neither depends on the other.

#### The dependency block, annotated

```hcl A dependency block, annotated
dependency "namespace" {                       # a label you choose; used below as dependency.namespace
  config_path = "../namespace"                 # the other unit's folder, relative to this unit

  mock_outputs = {                             # stand-in values for when that unit has no outputs yet
    name = "mock-namespace"
  }
  mock_outputs_allowed_terraform_commands = ["validate", "plan"]   # never use the stand-ins for apply
}

inputs = {
  namespace = dependency.namespace.outputs.name   # the baton: the other unit's output "name"
}
```

How Terragrunt gets `outputs.name`: before running this unit it runs `terraform output -json` in the `namespace` unit (reading its state on lab-k3s) and pulls out the value.

#### Why mocks exist, and why they're fenced off
On a brand-new environment nothing has been applied, so the namespace unit has no outputs. A `plan` of the podinfo unit would fail with "no outputs". **Mock outputs** let the plan run anyway with a fake value, so you can review the whole environment before applying any of it. But a fake value must never reach a real `apply`: you'd install podinfo into a namespace called `mock-namespace`. `mock_outputs_allowed_terraform_commands = ["validate", "plan"]` makes Terragrunt refuse the mocks for anything else.

#### run --all: the whole stack, in order
`terragrunt run --all -- plan` runs `plan` in every unit under the current folder. Terragrunt first builds a **DAG**, a "directed acyclic graph": a drawing of which unit depends on which, with no loops allowed. Then it runs units that have no unmet dependencies, then the ones waiting on those, and so on.

```text The DAG for dev
dev/namespace  ──outputs.name──▶  dev/podinfo
   runs first                       runs after namespace finishes
destroy goes the other way: podinfo first, then namespace
```

Two things to know about `run --all -- apply`:
- Terragrunt asks you **once**, up front, "are you sure you want to run apply in each unit?", then passes `-auto-approve` to every unit, because several units can't share one terminal prompt. So read the `run --all -- plan` output *before* you apply.
- The `--` separates Terragrunt's own flags from the Terraform command and its flags.

`terragrunt list --dag --tree` shows the order without running anything, and `terragrunt dag graph` prints it in Graphviz format.

#### Words you just met

| Word | Plain meaning |
|---|---|
| `dependency` block | Reads another unit's outputs and runs it first |
| Mock outputs | Stand-in values used before the other unit has outputs |
| `run --all` | Run one command in every unit under this folder, in order |
| DAG | The graph of which unit depends on which; no loops |
| `--` | Ends Terragrunt's flags; what follows goes to Terraform |

### Do
1. **Write the podinfo module.** Create `iac/modules/podinfo` with inputs `namespace`, `chart_version`, `replicas` (default 1) and `message`; one `helm_release` like week 31's; outputs `release` and `namespace`. Try it first; the reference is at the end of the day. Commit it on its own:
   ```bash
   cd ~/k8s-lab && git add iac/modules/podinfo && git commit -m "feat: podinfo module"
   ```

2. **Add the unit.**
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
     chart_version = "6.17.0" # example only: use the version you pinned in week 31
     replicas      = 1
     message       = "podinfo in ${include.root.locals.env}"
   }
   ```

3. **Look at the order, then run the environment.**
   ```bash
   cd ~/k8s-lab/iac/live/dev
   terragrunt list --dag --tree
   ```
   You should see `namespace` above `podinfo`, with podinfo nested under (or after) it. Then:
   ```bash
   terragrunt run --all -- plan
   ```
   You should see a list of the units in the order they'll run, then each unit's plan, with Terragrunt prefixing lines by the unit's path. The namespace exists from Day 2, so its plan says `No changes`; podinfo's says `1 to add`. Now apply:
   ```bash
   terragrunt run --all -- apply
   ```
   Terragrunt asks something like `Are you sure you want to run 'terragrunt apply' in each unit of the run queue displayed above? (y/n)`. Type `y`. There is no second prompt per unit. Then check:
   ```bash
   helm --kube-context lab-k3s -n dev-podinfo list
   kubectl --context lab-k3s -n tfstate get secret | grep dev-
   ```
   You should see the `podinfo` release `deployed`, and two state Secrets: `tfstate-default-dev-namespace` and `tfstate-default-dev-podinfo`.

4. **Make prod, and see the mock in action.**
   ```bash
   cd ~/k8s-lab/iac/live && cp -r dev prod
   find prod -name .terragrunt-cache -prune -exec rm -rf {} +    # don't copy dev's working folders
   ```
   Set `env = "prod"` in `prod/env.hcl` and `replicas = 2` in `prod/podinfo/terragrunt.hcl`. Without applying anything:
   ```bash
   cd prod && terragrunt run --all -- plan
   ```
   In the podinfo part of the output, find `namespace = "mock-namespace"`. That's the stand-in, because `prod/namespace` has no state yet.

5. **Break it twice.**
   First, delete the three `mock_outputs` lines in `prod/podinfo` and plan again from `prod/`:
   ```bash
   cd ~/k8s-lab/iac/live/prod && terragrunt run --all -- plan
   ```
   You should see an error saying the `namespace` dependency has no outputs (roughly: `... detected no outputs. Either the target module has not been applied yet, or the module has no outputs`). Put the lines back.

   Second, run apply in `prod/podinfo` alone, before `prod/namespace` exists:
   ```bash
   cd ~/k8s-lab/iac/live/prod/podinfo && terragrunt apply
   ```
   You should see the same "no outputs" error: the mocks exist, but `apply` isn't in the allowed list, so Terragrunt refuses them. That's the fence doing its job. Don't apply prod yet; Day 4 does it properly.

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add iac && git commit -m "feat: podinfo unit with a dependency, dev and prod"
   ```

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
Split it into `main.tf`, `variables.tf` and `outputs.tf` if you prefer the standard layout from week 32.
:::

### Check yourself

:::details Why must `mock_outputs` never be used by `apply`?
They're fake values. An apply would build real things with them, such as installing podinfo into a namespace called `mock-namespace`.
:::

:::details In which order did `run --all -- apply` run the two units, and how did Terragrunt know?
`namespace` first, then `podinfo`. The `dependency` block in podinfo points at `../namespace`, which puts that edge in the DAG.
:::

:::details What's different about approving a `run --all -- apply` compared with a single `terragrunt apply`?
You confirm once for the whole queue and each unit runs with `-auto-approve`, so there's no per-unit plan to approve. Read the `run --all -- plan` output first.
:::

:::details In which order would `run --all -- destroy` go?
The reverse: podinfo first, then the namespace.
:::

Docs: tgdep tgrun tglist tgdag tgimplicit

## Day 4: DRY environments and modules from git refs
Goal: Remove the copy-paste between dev and prod with a shared unit include, and pin prod to tagged module versions while dev follows your working copy.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (20 min)

#### The problem: dev and prod are twins
Open `dev/podinfo/terragrunt.hcl` and `prod/podinfo/terragrunt.hcl` side by side. They differ in one number (`replicas`). Everything else is the same text twice. Change the chart version in one and forget the other, and your environments quietly drift apart. Also, both point at the module *folder*, so any edit you make to the module for dev hits prod on its next run too. That's the week 32 problem again, one level up.

#### A form with most boxes pre-filled
Think of a printed form where the office has already filled in most boxes. You only fill in the two that are about you. `_common/podinfo.hcl` is the pre-filled form: the module source, the dependency and the shared inputs. Each environment's unit includes it and fills in only what differs. Where it breaks: on paper, you can't overwrite a pre-filled box. In Terragrunt you can: the unit's own `inputs` and blocks win over the included ones.

#### How the merge works

```text dev/podinfo/terragrunt.hcl after includes, simplified
from root.hcl:              remote_state (backend.tf)
from _common/k8s-providers: generate providers.tf
from _common/podinfo.hcl:   terraform { source = <local module path> }
                            dependency "namespace" { ... }
                            inputs = { namespace, chart_version, message }
from the unit itself:       inputs = { replicas = 1 }        <- merged in; the unit wins on clashes
```

The default merge is "shallow": `inputs` maps are merged key by key, and a block the unit defines itself (such as its own `terraform { source = ... }`) replaces the included one. That's how prod can override just the source. An included file can't include another file, so each unit lists all its includes itself.

One trap: a relative path written in `_common/podinfo.hcl`, like `config_path = "../namespace"`, is safest written as `"${get_original_terragrunt_dir()}/../namespace"`. `get_original_terragrunt_dir()` returns the folder of the *unit* being run, so the path resolves from `dev/podinfo/`, not from `_common/`.

#### Dev follows, prod is pinned
A Terragrunt git source looks just like a Terraform module source from week 32:

```text
git::ssh://git@github.com/YOUR-USER/k8s-lab.git//iac/modules/podinfo?ref=podinfo-v0.1.0
```

Terragrunt downloads the whole repository (everything before `//`) and runs the folder after it, so modules that refer to each other by relative path keep working. The usual pattern:
- **dev** uses the local path, so your edits show up at once.
- **prod** pins a tag. Promoting a change to prod is a one-line pull request that bumps the `ref`.

Two flags help while you work: `--source-update` makes Terragrunt download a git source again (handy if it cached a branch), and `--source /path/to/checkout` points a unit at a local folder for one run while you debug.

#### Words you just met

| Word | Plain meaning |
|---|---|
| DRY environment | Environment folders hold only what differs |
| Shallow merge | Included settings merged; the unit's own values and blocks win |
| `get_original_terragrunt_dir()` | The folder of the unit being run, even inside an include |
| Pin | Fix a caller to one exact version (a tag) |
| Promote | Move a tested change from dev to prod by bumping prod's ref |

### Do
1. **Write the shared include and shrink both units.** Create `_common/podinfo.hcl` with the `terraform` source, the `dependency` block and the shared inputs (`namespace`, `chart_version`, `message`). Shrink `dev/podinfo/terragrunt.hcl` to its three includes (`root`, `k8s`, `podinfo`) plus `inputs = { replicas = 1 }`. Reference below; try it first. Check dev still means the same thing:
   ```bash
   cd ~/k8s-lab/iac/live/dev && terragrunt run --all -- plan
   ```
   You should see `No changes` for the namespace. Podinfo should be clean too, except for the message if the shared wording differs from Day 3's (the reference's does, so expect that one change). Apart from that, a refactor that changes nothing real should plan clean.

2. **Tag the module and push.**
   ```bash
   cd ~/k8s-lab && git add iac && git commit -m "refactor: shared podinfo include"
   git push -u origin phase-08/week-33-terragrunt
   git tag -a podinfo-v0.1.0 -m "podinfo module v0.1.0" && git push origin podinfo-v0.1.0
   ```
   Prod's namespace unit will use `app-namespace-v0.2.0`, which you tagged in week 32.

3. **Pin prod to the tags.** Give each prod unit its own `terraform` block, which overrides the source from the include:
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
   Do the same in `prod/namespace/terragrunt.hcl` with `//iac/modules/app-namespace?ref=app-namespace-v0.2.0`.

4. **Plan both environments from the top, then apply prod.**
   ```bash
   cd ~/k8s-lab/iac/live
   terragrunt run --all -- plan
   ```
   You should see four units. Dev's two say `No changes`; prod's namespace says `2 to add` (namespace and quota) and prod's podinfo `1 to add`, still with the mock namespace in its plan. Then:
   ```bash
   cd prod && terragrunt run --all -- apply      # y
   helm --kube-context lab-k3s -n prod-podinfo get values podinfo
   ```
   You should see `replicaCount: 2` and `ui: message: ...` in the values. Note the order: the namespace unit applied first, so podinfo got the real name, not the mock.

5. **Break it twice.** In `prod/podinfo`, set the ref to `podinfo-v9.9.9` and plan in that folder:
   ```bash
   cd ~/k8s-lab/iac/live/prod/podinfo && terragrunt plan
   ```
   You should see a download error from git, roughly `... couldn't find remote ref podinfo-v9.9.9` or `Remote branch ... not found`. Then fix the ref but drop the `//` (write `k8s-lab.git/iac/modules/podinfo`) and run the same plan again. This time git can't even find the repository, because Terragrunt thinks the folder path is part of the repo URL. What it teaches: the ref must exist, and `//` is the line between "which repo" and "which folder in it". Put the correct source back.

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add iac && git commit -m "refactor: prod pinned to module tags"
   ```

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
The shared message is `podinfo, managed by terragrunt`, so dev's first plan after this refactor shows a one-line change to the release values; that's expected. The prod namespace unit is a copy of dev's namespace unit (includes `root` and `k8s`, the same inputs) with its own `terraform` block pinned to `app-namespace-v0.2.0`.
:::

### Check yourself

:::details What part of a unit lives in `_common/`, and what stays in the environment folder?
`_common/` holds the source, the dependency and the inputs every environment shares. The environment folder holds only what differs: `replicas`, and for prod the pinned source.
:::

:::details How do you promote a module change from dev to prod?
Merge the module change (dev picks it up through the local path), tag a new version, then open a one-line pull request that bumps prod's `ref` to the new tag.
:::

:::details Why does the `//` in a git source matter?
It separates the repository URL from the folder inside it. Without it, the folder path is treated as part of the repository address and the download fails.
:::

:::details Why use `get_original_terragrunt_dir()` in `_common/podinfo.hcl`?
So `../namespace` is resolved from the unit being run (such as `dev/podinfo`), not from the `_common/` folder.
:::

Docs: tgincludes tgtf tfmodsrc tgfuncs

## Day 5: run --all in practice, filters, hooks and the new CLI
Goal: Control which units a `run --all` touches, add a hook, and recognise the old CLI forms so you can translate older docs.

:::note
**Outside reading needed today: none required.** If a flag on this page is rejected by your version, look it up in the "CLI Redesign" migration table in the Terragrunt docs (linked at the bottom); that is the one place to check.
:::

### Learn (20 min)

#### The problem: "all" is sometimes too much
From `iac/live`, `run --all` touches every unit in dev *and* prod. Often you want only prod, or everything except prod, or you want to run something extra after each apply (a quick health check). And you'll meet blog posts written for the old Terragrunt CLI, which look like a different tool.

#### A bus route with stops
Picture `run --all` as a bus that visits every stop (unit) under the folder you're in, in DAG order. Three controls:
- A **filter** is telling the driver "only stop in the prod part of town", or "skip prod".
- **Parallelism** is how many buses run at once. With `--parallelism 1` there's one bus, so the log reads in order. Handy when you're debugging.
- A **hook** is something that happens at a stop before or after passengers get off: "after every `apply`, run `helm status`".

Where it breaks: a bus can skip a stop freely. Terragrunt still needs dependency outputs, so if you filter out a unit that another unit depends on, the dependent unit still reads its outputs from state (or uses mocks during plan).

#### Filters
`--filter` takes a small query: a path glob like `'./prod/**'` ("everything under prod"), or a negated one like `'!./prod/**'`. Always quote it, so the shell doesn't expand `*` or `!`. The filter flag is new (2025 to 2026); older versions used `--queue-include-dir` and `--queue-exclude-dir`, which still work as aliases in many versions. If `--filter` is rejected, use those.

#### Hooks, annotated

```hcl An after_hook, annotated
terraform {
  source = "${get_repo_root()}/iac/modules/podinfo"

  after_hook "helm_status" {                 # a label you choose
    commands     = ["apply"]                 # run only after terraform apply
    execute      = ["helm", "--kube-context", "lab-k3s", "-n", "${local.env}-podinfo", "status", "podinfo"]
                                             # the command, as a list: program first, then each argument
    run_on_error = false                     # skip it if the apply failed
  }
}
```

`execute` is a list, not one string: each argument is its own item, so spaces and quotes never need escaping. Hooks run in the unit's working folder inside `.terragrunt-cache`. `before_hook` works the same way, before the command.

#### Translating old docs
In 2025 Terragrunt redesigned its CLI. Old posts are still useful if you translate them:

| Old form | Current form |
|---|---|
| `terragrunt run-all plan` | `terragrunt run --all -- plan` |
| `--terragrunt-non-interactive` | `--non-interactive` |
| `--terragrunt-parallelism 2` | `--parallelism 2` |
| `terragrunt hclfmt` | `terragrunt hcl fmt` |
| `terragrunt graph-dependencies` | `terragrunt dag graph` |
| `TERRAGRUNT_NON_INTERACTIVE=true` | `TG_NON_INTERACTIVE=true` |

`--non-interactive` (or `TG_NON_INTERACTIVE=true`) answers "yes" to Terragrunt's own prompts. CI uses it. On your laptop, prefer the prompt.

#### Words you just met

| Word | Plain meaning |
|---|---|
| `--filter` | Choose which units a `run --all` includes |
| `--parallelism N` | At most N units at once |
| Hook | A command run before or after a Terraform command in a unit |
| `--non-interactive` | Don't prompt; assume yes |
| Strict mode | A setting that turns deprecation warnings into errors |

### Do
1. **Filter.**
   ```bash
   cd ~/k8s-lab/iac/live
   terragrunt run --all --filter './prod/**' -- plan
   terragrunt run --all --filter '!./prod/**' -- plan
   terragrunt run --all --parallelism 1 -- plan
   ```
   You should see only the two prod units in the first run, only the two dev units in the second, and all four in the third, one at a time. If your version says `flag provided but not defined: -filter`, use `--queue-include-dir './prod/*'` and `--queue-exclude-dir './prod/*'` instead, and note it in `notes/mistakes.md`.

2. **Add a hook.** Add the `after_hook` above to the `terraform` block in `_common/podinfo.hcl`, plus a `locals` block in the same file that reads the environment name (reference below). Then:
   ```bash
   cd ~/k8s-lab/iac/live/dev && terragrunt run --all -- apply      # y
   ```
   After the podinfo unit's apply output you should see the hook's output, roughly `NAME: podinfo ... STATUS: deployed`, with a Terragrunt log line naming the hook `helm_status`. The namespace unit doesn't run it, because it doesn't include `_common/podinfo.hcl`.

   Prod defines its own `terraform` block, which replaces the included one, so its hook may be gone. Check, and look for `after_hook` in the output:
   ```bash
   cd ~/k8s-lab/iac/live/prod/podinfo && terragrunt render | grep -n after_hook
   ```
   If it's missing, copy the hook into prod's `terraform` block.

3. **See a whole environment's outputs.**
   ```bash
   cd ~/k8s-lab/iac/live/dev && terragrunt run --all -- output
   ```
   You should see each unit's outputs (`name`, `quota_enabled`, then `namespace`, `release`), each line prefixed with the unit it came from.

4. **Draw the graph.**
   ```bash
   cd ~/k8s-lab/iac/live && terragrunt dag graph > ~/k8s-lab/notes/week-33-dag.dot
   cat ~/k8s-lab/notes/week-33-dag.dot
   ```
   You should see a `digraph` with lines like `"dev/podinfo" -> "dev/namespace";` (an arrow from a unit to what it depends on). To see it as a picture, install Graphviz and draw it:
   ```bash
   sudo dnf install -y graphviz
   dot -Tsvg ~/k8s-lab/notes/week-33-dag.dot > ~/k8s-lab/notes/week-33-dag.svg
   ```

5. **Break it: old forms and a failing hook.**
   ```bash
   cd ~/k8s-lab/iac/live/dev && terragrunt run-all plan
   cd namespace && terragrunt plan --terragrunt-non-interactive
   ```
   Record what *your* version says for each: a deprecation warning that still runs, or an error naming the new form. Both are fine; the point is to recognise the message. Then make the hook fail: set `execute = ["false"]` (the `false` command always exits 1) and apply dev again with `terragrunt run --all -- apply` from `iac/live/dev`. You should see the apply succeed, then an error that the hook `helm_status` failed, and the unit reported as failed. What it teaches: a failing after-hook marks the run failed even though Terraform's changes were made. Fix the hook.

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add iac notes && git commit -m "feat: terragrunt hooks and filters"
   ```

:::details Stuck? Reference solution for the hook (write yours first)
```hcl iac/live/_common/podinfo.hcl (additions)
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
Dependency outputs aren't available inside hook arguments in every version, so the hook builds the namespace from the environment name, which follows the same `<env>-podinfo` rule as the namespace unit.
:::

### Check yourself

:::details How would you plan only the prod environment from `iac/live`?
`terragrunt run --all --filter './prod/**' -- plan`, or simply `cd prod && terragrunt run --all -- plan`.
:::

:::details What does a hook run, where, and when?
The command in `execute`, in the unit's working folder inside `.terragrunt-cache`, before or after the Terraform commands listed in `commands`.
:::

:::details How would you translate `terragrunt run-all apply --terragrunt-non-interactive` into today's CLI?
`terragrunt run --all --non-interactive -- apply`.
:::

:::details Why is `execute` a list and not one string?
Each argument is a separate item, so Terragrunt runs the program directly without a shell, and spaces or quotes in arguments need no escaping.
:::

Extra reading (optional): the "CLI Redesign" page in the Terragrunt docs has the full old-to-new table.

Docs: tgrun tgfilter tghooks tgcli tgstrict

## Day 6 (weekend): Promote a change and rebuild both environments
Goal: Ship a module change through dev to prod with a tag bump, then destroy and rebuild both environments with `run --all`. Allow about 3 hours.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (15 min)

#### Promotion: a change travels by tag
This weekend puts the week together. A module change reaches the environments in two separate steps:

```text Promotion path
1. edit iac/modules/podinfo  ──commit──▶  dev sees it at once (local path)
                                           you check it in dev
2. git tag podinfo-v0.2.0    ──one-line PR bumps prod's ref──▶  prod sees it
```

Think of a restaurant testing a new dish. First the kitchen staff eat it (dev). Only when it's good does it go on the printed menu (the tag), and only when the manager signs the menu change (the prod pull request) do customers get it. Where it breaks: a restaurant can taste-test in minutes. Dev for a real platform should run for a while, under real use, before you promote.

The prod pull request is one line, which makes it easy to review: "prod moves from v0.1.0 to v0.2.0". The changelog in the module's README says what that means.

#### Destroy and rebuild: proof that the code is the truth
`terragrunt run --all -- destroy` tears down every unit in **reverse** DAG order (podinfo before namespace). `run --all -- apply` builds them again in forward order. If the rebuild works and the next plan says `No changes` everywhere, you've proved three things at once: the modules work, the dependency graph is right, and nothing depended on a manual step you forgot to write down. If an output was missing or a mock leaked into a real run, it shows up here.

Destroy removes the *objects*, not the state Secrets. Each Secret stays, holding a state with an empty resource list, so the rebuild reuses the same names. You delete a unit's Secret only when you remove that unit for good.

#### A word on explicit stacks
Terragrunt also has **explicit stacks**: a `terragrunt.stack.hcl` file that *generates* unit folders from a catalog of templates. This course keeps plain folders of units, which are easier to read while you learn. Generation pays off when you have many near-identical environments (say, one per customer). The optional Terragrunt docs page on stacks explains the trade-off.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Promotion | Moving a tested change from dev to prod |
| Changelog | The list of what each module version changed |
| Explicit stack | `terragrunt.stack.hcl` that generates units from templates |
| Idempotent | Running it again changes nothing; a clean second plan proves it |

### Do
1. **Change the module; dev follows.** Add a `color` input to the podinfo module, mapped to the chart's `ui.color` value, default `"#2e7d32"`, a green (reference below). The module has no README yet, so add `iac/modules/podinfo/README.md` like the one from week 32: purpose, inputs and outputs, and a `## Changelog` with `v0.1.0: first version` and `v0.2.0: color input`. Commit both. Then:
   ```bash
   cd ~/k8s-lab/iac/live/dev && terragrunt run --all -- plan
   ```
   You should see podinfo's `helm_release.this` as `~ update in-place`, with the values string changing to include the colour. Prod isn't touched: it's pinned to `v0.1.0`. Apply dev, then look:
   ```bash
   terragrunt run --all -- apply                                   # y
   kubectl --context lab-k3s -n dev-podinfo port-forward svc/podinfo 9898:9898
   ```
   Open `http://localhost:9898` (from the host, or through an SSH tunnel). The page background should now be green instead of podinfo's default blue. `Ctrl+C` stops the port-forward.

2. **Tag and promote.**
   ```bash
   cd ~/k8s-lab && git push
   git tag -a podinfo-v0.2.0 -m "podinfo module v0.2.0" && git push origin podinfo-v0.2.0
   ```
   Change prod's podinfo `ref` from `podinfo-v0.1.0` to `podinfo-v0.2.0` and commit that one line on its own:
   ```bash
   cd ~/k8s-lab && git add iac && git commit -m "chore(prod): podinfo v0.2.0"
   ```
   Then plan prod:
   ```bash
   cd ~/k8s-lab/iac/live/prod && terragrunt run --all -- plan
   ```
   You should see `No changes` for the namespace unit and one in-place update for podinfo. Apply it.

3. **Destroy and rebuild everything, timing each step.**
   ```bash
   cd ~/k8s-lab/iac/live
   time terragrunt run --all -- destroy          # y
   kubectl --context lab-k3s -n tfstate get secret | grep -E 'dev-|prod-'
   time terragrunt run --all -- apply            # y
   terragrunt run --all -- plan
   ```
   You should see the destroy run podinfo units before namespace units, then four state Secrets still listed, then the apply in forward order. The final plan should say `No changes` for all four units. Write both times in your notes. If a unit isn't clean on the second plan, read what it wants to change: often a default the provider fills in that your module doesn't set, which you then set explicitly.

4. **Write the README.** Create `iac/live/README.md`: the folder layout, how to add a unit, how state Secrets are named, how to promote a module version, and the commands from step 3. Commit it now, before the next step's throwaway commit:
   ```bash
   cd ~/k8s-lab && git add iac/live/README.md && git commit -m "docs: terragrunt live readme"
   ```

5. **Break it: a dependency loop.** Make a throwaway commit that adds a `dependency "podinfo" { config_path = "../podinfo" }` block to `dev/namespace/terragrunt.hcl`:
   ```bash
   cd ~/k8s-lab && git add iac/live/dev/namespace && git commit -m "tmp: cycle"
   cd iac/live/dev && terragrunt run --all -- plan
   ```
   You should see an error about a dependency cycle between `dev/namespace` and `dev/podinfo` (wording varies, roughly `Found a dependency cycle between modules`). The "A" in DAG means no loops: Terragrunt can't decide which goes first. Drop the commit:
   ```bash
   cd ~/k8s-lab && git reset --hard HEAD~1
   ```
   `reset --hard` throws away the last commit *and* any uncommitted changes, so make sure `git status` was clean apart from the cycle before you ran it.

6. **Write up and merge.** In `notes/week-33.md`: what Terragrunt adds over plain Terraform, the 2025 CLI changes, and how you'd explain dev-to-prod promotion to a colleague. Then:
   ```bash
   cd ~/k8s-lab && git add . && git status       # no .terragrunt-cache, no tfstate
   git commit -m "feat: podinfo v0.2.0 promoted to prod, terragrunt readme"
   git push && gh pr create --fill --base main && gh pr checks --watch && gh pr merge --merge
   ```
   If `gh pr checks` reports no checks, merge on its own:
   ```bash
   gh pr merge --merge
   ```

:::details Stuck? Reference solution for the `color` input (write yours first)
```hcl iac/modules/podinfo (changes)
variable "color" {
  type    = string
  default = "#2e7d32"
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
The prod plan after the ref bump shows an in-place update of `helm_release.this` with the new `values`, and nothing for the namespace unit.
:::

### Check yourself

:::details Which commit changed dev, and which changed prod?
The module commit changed dev, because dev uses the local path. The one-line ref bump changed prod.
:::

:::details After the rebuild, did every unit's plan show no changes? If not, why?
It should. If not, the usual cause is an attribute the provider or chart fills in that your code doesn't set, so each plan sees a difference. Set it explicitly in the module.
:::

:::details Why do the state Secrets survive a destroy?
Destroy removes the objects and writes an empty state; the backend keeps the Secret. That lets the next apply reuse the same state name.
:::

:::details When would explicit stacks be worth adopting over plain folders?
When you have many near-identical environments, so generating unit folders from templates saves more than it costs in readability.
:::

Docs: tgstacks tgexample tgrun gtag
