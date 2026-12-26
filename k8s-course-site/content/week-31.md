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

Phase 8 is a new layer, so this week starts from zero: no Terraform knowledge is assumed. Each day has the usual shape (**Learn**, **Do** with what you should see, **Check yourself**). You need lab-k3s running from Day 4 on; Days 1 to 3 only touch files on your own disk, so nothing you do there can harm a cluster.

### This week's git habit
- Work on `phase-08/week-31-terraform`, commit at the end of every day, merge on Day 6.
- Commit `.tf` files and `.terraform.lock.hcl`. Never commit `terraform.tfstate`, `.terraform/` or saved plans; Day 1 sets up `.gitignore` so you can't by accident.
- Run `terraform fmt` before each commit (from Day 3 on).

### What you'll have by Sunday
- Terraform installed from the HashiCorp repository, a `.gitignore` that keeps state and provider binaries out of git, and the lock files committed.
- Four small configurations in `iac/learn/`, from a local file up to team namespaces on lab-k3s.
- A Helm release on lab-k3s that Terraform created, upgraded and destroyed, and notes on what Terraform does and doesn't notice.

## Day 1: Install Terraform and run the core loop
Goal: Install Terraform on the Rocky host, understand what it's for, and take one resource through `init`, `plan`, `apply` and `destroy`.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### The problem: scripts don't remember
So far you've built machines and clusters with shell scripts (`infra/build-lab-kubeadm.sh`) and YAML. Scripts are a list of steps: "create this VM, then that one". Run a script twice and it tries to create everything twice, unless you guard each step by hand, as the add-ons stage of `build-lab-kubeadm.sh` does. Change one VM's memory and you have to write new steps to change it. Delete a line from the script and the VM it made stays forever, because the script has no idea it ever made it.

Kubernetes solved this for things *inside* a cluster with a controller loop: you declare what you want, it works out the steps. **Terraform** brings the same idea to things *outside* any cluster: VMs, networks, DNS records, cloud accounts, and (as you'll see on Day 4) even Kubernetes objects.

#### Declarative infrastructure, the shopping-list way
A script says "go to the shop, buy milk, buy eggs". A declarative file says "the fridge should contain milk and eggs". Before shopping, you look in the fridge, see there's already milk, and only buy eggs. Next week you cross eggs off the list, and someone takes the eggs out.

Terraform does exactly that. You write the desired fridge in **HCL** (HashiCorp Configuration Language), and Terraform works out the shopping trip.

Where the analogy breaks: Terraform doesn't actually look in the whole fridge. It only checks the items it bought itself, which it remembers in a notebook called **state**. That notebook is the most important (and most dangerous) part of Terraform, and this whole phase keeps coming back to it.

#### The three things Terraform compares

```text
  your .tf files            terraform.tfstate           the real world
 (what you want)    vs   (what Terraform built     vs   (what actually
                          and remembers)                exists now)
          \                       |                       /
           +-------------- terraform plan ---------------+
                                  |
                     the difference = the plan
                     (+ create, ~ change, - destroy, -/+ replace)
```

#### The core loop: four commands
1. **`terraform init`**: get ready. Downloads the **providers** this folder needs and sets up where state is kept. Run once per folder, and again when you add a provider.
2. **`terraform plan`**: dry run. Refreshes its notes from the real world, compares, and prints what it *would* do. Changes nothing.
3. **`terraform apply`**: does it. Shows the plan again, asks you to type `yes`, makes the changes, and writes the result into state.
4. **`terraform destroy`**: removes everything the state lists.

#### Providers and resources
Terraform itself knows nothing about files, VMs or Kubernetes. A **provider** is a plugin that talks to one API: the `local` provider manages files on this machine, the `kubernetes` provider talks to a Kubernetes API server, the `libvirt` provider (week 34) talks to libvirt. Providers are downloaded from the **Terraform Registry** by their **source address**, such as `hashicorp/local` (publisher/name).

A **resource** is one thing a provider creates and Terraform owns. Read today's configuration:

```hcl iac/learn/01-local/main.tf, annotated
terraform {                                  # settings for Terraform itself
  required_version = ">= 1.6"                # refuse to run on an older Terraform
  required_providers {
    local = {                                # the local name you'll use for this provider
      source  = "hashicorp/local"            # where to download it from: publisher/name
      version = "~> 2.5"                     # any 2.x from 2.5 up, never 3.0
    }
  }
}

resource "local_file" "hello" {             # resource TYPE "local_file", local NAME "hello"
  filename        = "${path.module}/out/hello.txt"   # path.module = this folder
  content         = "Hello from Terraform\n"         # what goes in the file
  file_permission = "0644"
}
```

HCL basics in that file: **blocks** have a type, optional labels in quotes, and a body in `{ }`. Inside, `name = value` lines are **arguments**. `"${...}"` inserts a value into a string. The resource's full **address** is `local_file.hello`: type, dot, name. You'll see that address in every plan.

`~> 2.5` is the "pessimistic" version constraint: it allows the right-most number you wrote to grow (`2.5`, `2.6`, `2.9`) but not the one before it (no `3.0`). A new major version may change things, so you choose when to take it.

#### The lock file
`init` writes `.terraform.lock.hcl`, recording the exact provider versions it chose and their checksums. Commit it, like a package lock file, so every machine and every future you gets the same providers. The `.terraform/` folder (the downloaded provider binaries) stays out of git.

#### State, and why it is dangerous
After `apply`, Terraform writes `terraform.tfstate`: a JSON file listing every resource it created, with all their attributes. It's Terraform's memory, so:
- **Lose it** and Terraform forgets it built anything. The next `apply` tries to create everything again (and for real infrastructure, fails on duplicates or makes copies), while the old objects become orphans nobody manages.
- **Leak it** and you leak secrets: state stores every attribute in plain text, including passwords (Day 2 shows this).
- **Two people applying at once** with two copies of state each think they're right, and the result is a mess.
- **Hand-editing it** is surgery without anaesthetic.

So state never goes in git. For this week it stays as a local file in each folder. Week 32 moves it into lab-k3s with locking, which fixes the "lose it" and "two at once" problems.

#### Terraform or OpenTofu?
In 2023 HashiCorp moved Terraform to the Business Source License, which isn't open source. **OpenTofu** is the open-source fork, run by the Linux Foundation. Its `tofu` command is a drop-in replacement that reads the same `.tf` files. This course works with either. They are slowly drifting apart at the edges (OpenTofu has built-in state encryption, for example), so when you look something up, check the docs for the tool you use.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Terraform / OpenTofu | Tools that make real infrastructure match your declared files |
| HCL | The language of `.tf` files: blocks, labels, arguments |
| Provider | A plugin that talks to one API (files, Kubernetes, libvirt) |
| Resource | One thing a provider creates and Terraform owns; address `type.name` |
| State | Terraform's notebook of what it built (`terraform.tfstate`) |
| Plan | The difference between files, state and reality, as a list of actions |
| Lock file | `.terraform.lock.hcl`: exact provider versions and checksums; committed |
| `~>` | Version constraint: allow the last number you wrote to grow, nothing bigger |

### Do
1. **Start the branch and install Terraform** from HashiCorp's RHEL repository (Rocky uses the same packages):
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-08/week-31-terraform
   sudo dnf install -y dnf-plugins-core
   sudo dnf config-manager --add-repo https://rpm.releases.hashicorp.com/RHEL/hashicorp.repo
   sudo dnf install -y terraform
   terraform version
   ```
   You should see something like `Terraform v1.1x.y on linux_amd64`. If `dnf --version` says 5, the `config-manager` syntax is different, so use this line instead of the `--add-repo` one:
   ```bash
   sudo dnf config-manager addrepo --from-repofile=https://rpm.releases.hashicorp.com/RHEL/hashicorp.repo
   ```
   If `dnf install` can't find packages for your release, HashiCorp may not have published for Rocky 10 yet: download the Linux amd64 zip from HashiCorp's Terraform install page instead and put the `terraform` binary in `~/.local/bin`.

   Turn on tab completion (it adds a line to `~/.bashrc`):
   ```bash
   terraform -install-autocomplete && source ~/.bashrc
   ```

2. **Optional: try OpenTofu side by side.** Read the installer before running it:
   ```bash
   curl --proto '=https' --tlsv1.2 -fsSL https://get.opentofu.org/install-opentofu.sh -o /tmp/install-opentofu.sh
   less /tmp/install-opentofu.sh                  # q to quit
   bash /tmp/install-opentofu.sh --install-method rpm
   tofu version
   ```
   You should see `OpenTofu v1.x.y`. Everything this week works with `tofu` in place of `terraform`.

3. **Keep state, provider binaries and plans out of git**, before you create any:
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
   `*.tfstate.*` catches `terraform.tfstate.backup`, which Terraform writes next to the state and which is just as secret.

4. **Write the first configuration.** Type `iac/learn/01-local/main.tf` from the annotated version above (comments optional).

5. **Run the loop, one command at a time, and read each result.**
   ```bash
   cd ~/k8s-lab/iac/learn/01-local
   terraform init
   ```
   You should see roughly:
   ```text Expected output, roughly
   Initializing provider plugins...
   - Finding hashicorp/local versions matching "~> 2.5"...
   - Installing hashicorp/local v2.5.3...
   - Installed hashicorp/local v2.5.3 (signed by HashiCorp)
   Terraform has created a lock file .terraform.lock.hcl to record the provider
   selections it made above.
   Terraform has been successfully initialized!
   ```
   Your version number may be newer. Look at what it left:
   ```bash
   ls -a
   cat .terraform.lock.hcl
   ```
   `ls -a` shows `.terraform/` and `.terraform.lock.hcl`, and the lock file shows the version and a list of `hashes`.

   ```bash
   terraform plan
   ```
   You should see a block starting `# local_file.hello will be created`, lines prefixed with `+` (to be created), some values shown as `(known after apply)`, and at the end `Plan: 1 to add, 0 to change, 0 to destroy.` Nothing has been created yet: `ls out` fails.

   ```bash
   terraform apply          # read the plan, then type yes
   cat out/hello.txt
   terraform plan
   ```
   You should see `Apply complete! Resources: 1 added, 0 changed, 0 destroyed.`, the file's text, and then `No changes. Your infrastructure matches the configuration.` That second plan is the shopping list against a full fridge: nothing to buy.

6. **Look inside the state.** It's JSON:
   ```bash
   terraform state list
   jq '.resources[0].instances[0].attributes | {filename, content, id}' terraform.tfstate
   ```
   You should see `local_file.hello`, then the filename, content and an `id` (a checksum of the content). This is Terraform's memory. Note: you should normally read state with `terraform state` and `terraform show`, not by opening the file; `jq` is just to show you it's plain text.

7. **Break it on purpose: change reality behind Terraform's back.**
   ```bash
   echo tampered > out/hello.txt
   terraform plan
   ```
   You should see that Terraform noticed, with a plan that recreates the file: roughly `# local_file.hello will be created` and `Plan: 1 to add`, possibly after a note that objects changed outside of Terraform. The local provider checks the file's checksum on every plan; if it doesn't match what it wrote, it treats its file as gone. Now delete the file and plan again:
   ```bash
   rm out/hello.txt && terraform plan
   ```
   Same plan: `1 to add`. Put it back and tidy up:
   ```bash
   terraform apply          # yes
   cat out/hello.txt        # Hello from Terraform
   terraform destroy        # read the plan: "- destroy", 1 to destroy; type yes
   ls out/ ; terraform state list
   ```
   You should see `Destroy complete! Resources: 1 destroyed.`, an empty `out/` folder, and an empty state list.

8. **Commit.** The lock file goes in, the state doesn't:
   ```bash
   cd ~/k8s-lab && git add .gitignore iac && git status --short
   git commit -m "feat: terraform installed, first local config"
   ```
   `git status --short` should list `.gitignore`, `iac/learn/01-local/.terraform.lock.hcl` and `iac/learn/01-local/main.tf`, and never `terraform.tfstate` or `.terraform/`. If it does list them, your `.gitignore` lines didn't save. Check them with:
   ```bash
   tail .gitignore
   ```

### Check yourself
:::details What are the four commands in the core loop, and which one changes nothing?
`init` (get providers and state ready), `plan` (show the difference, change nothing), `apply` (make the changes and update state), `destroy` (remove everything in state). `plan` changes nothing.
:::

:::details Why is `.terraform.lock.hcl` committed but `terraform.tfstate` ignored?
The lock file pins provider versions so every machine uses the same ones, and holds no secrets. State holds every attribute in plain text, including secrets, and must have exactly one shared copy, which git can't guarantee.
:::

:::details How did Terraform notice that you edited the file by hand?
During `plan` it refreshes: it asks the provider to read each resource in state. The local provider compared the file's checksum with the one it stored, saw a mismatch, and reported the file as gone, so the plan recreated it.
:::

:::details What happens if you delete `terraform.tfstate` and run `apply` again?
Terraform has no memory of the file, so it plans to create it as if new. For a local file that's harmless; for a VM it would mean a duplicate or an error, with the original left unmanaged.
:::

Docs: tfintro tfinstall tfinit tfplan tflockfile tofuinst

## Day 2: Variables, outputs, locals and the random provider
Goal: Make a configuration reusable with typed, validated variables, derive values with locals, and expose results with outputs.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### The problem: hard-coded values
Day 1's file had its filename and content written straight in. To make a second copy for "prod", you'd copy the folder and edit it, and soon you have two folders that drift apart. Real configurations take **inputs**, compute some **intermediate values**, and report **results**. HCL has one block for each.

Think of a function in any programming language, or a recipe card:
- **Variables** are the ingredients you're handed (inputs).
- **Locals** are the bits you prepare once and reuse while cooking (private helpers).
- **Outputs** are the dish you hand back (results others can read).

#### Variables: typed inputs with rules

```hcl variables.tf, annotated
variable "env" {                       # use it as var.env
  type        = string                 # must be text
  description = "Environment name, used in every resource name."
  validation {                         # your own rule, checked before any plan
    condition     = contains(["dev", "prod"], var.env)   # true means OK
    error_message = "env must be dev or prod."           # shown when false
  }
}                                      # no default: Terraform asks, or you must set it

variable "teams" {
  type    = list(string)               # a list of text values, like ["web", "data"]
  default = []                         # used if nobody sets it
}
```

Types you'll meet: `string`, `number`, `bool`, `list(<type>)`, `map(<type>)` (named values, like `{web = "a", data = "b"}`), and `object({...})` (a record with fixed fields). A wrong type fails before Terraform does anything.

**Where values come from**, lowest priority first (later ones win):

```text
default in the variable block
  < TF_VAR_env=... environment variable
    < terraform.tfvars file (loaded automatically)
      < *.auto.tfvars files (loaded automatically)
        < -var-file=... and -var env=... on the command line
```

#### Locals: compute once, use everywhere

```hcl
locals {
  prefix = "lab-${var.env}"            # use it as local.prefix, e.g. "lab-dev"
}
```

Change the rule in one place and every name that uses it follows.

#### Outputs: results you can read later

```hcl
output "db_password" {
  value     = random_password.db.result   # an attribute of a resource
  sensitive = true                         # hide it in normal output
}
```

After `apply`, `terraform output` prints them all. Week 32 has other configurations read them.

#### References build the order for you
When resource B uses an attribute of resource A (`random_pet.name.id`), Terraform knows A must exist first. It builds a **dependency graph** from these references and creates things in the right order, in parallel where it can. You almost never need to say `depends_on` yourself.

#### The random provider, and a warning about state
The `random` provider makes random values: `random_pet` makes readable names like `lab-dev-calm-otter`, `random_password` makes passwords. They're generated **once** at create time and then remembered in state, so they stay the same on every later plan. They only change when the resource is **replaced**, for example because one of its inputs changed.

`random_password` marks its result *sensitive*, so plans and outputs show `(sensitive value)`. But sensitive only means "hidden on screen": the real value sits in `terraform.tfstate` in plain text. This is the "leak it" danger from Day 1, and you'll see it with your own eyes in step 2.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Variable | An input, used as `var.name`; can have a type, default and validation |
| `terraform.tfvars` | A file of variable values, loaded automatically |
| `TF_VAR_name` | An environment variable that sets `var.name` |
| Local | A named helper value inside the configuration, used as `local.name` |
| Output | A result printed after apply and readable with `terraform output` |
| Sensitive | Hidden on screen, but still stored in state in plain text |
| Dependency graph | The order Terraform works out from references between resources |
| Replace | Destroy and recreate, shown as `-/+` in a plan |

### Do
1. **Write the configuration.** Create `iac/learn/02-values/` with three files:
   - `variables.tf`: `env` (string, only `dev` or `prod`, no default), `teams` (list of strings, default `[]`), `length` (number, default `2`);
   - `main.tf`: the `terraform` block with the `local` and `random` providers, a local `prefix = "lab-${var.env}"`, a `random_pet` using `local.prefix` and `var.length`, a `random_password` of length 24 with no special characters, and a `local_file` writing a summary to `out/summary.txt`;
   - `outputs.tf`: `name`, `team_prefixes` (a list built from the teams) and `db_password` (sensitive).

   Try it yourself from the annotated pieces above; the full solution is in the reference below. Then set values in `terraform.tfvars`:
   ```hcl iac/learn/02-values/terraform.tfvars
   env   = "dev"
   teams = ["web", "data"]
   ```

2. **Apply and read the outputs.**
   ```bash
   cd ~/k8s-lab/iac/learn/02-values
   terraform init && terraform apply
   terraform output
   ```
   You should see `Plan: 3 to add`, then after `yes`, something like:
   ```text Expected output, roughly
   db_password = <sensitive>
   name = "lab-dev-calm-otter"
   team_prefixes = [
     "lab-dev-web",
     "lab-dev-data",
   ]
   ```
   Now see where "sensitive" stops protecting you:
   ```bash
   terraform output -raw db_password; echo
   grep -c '"result"' terraform.tfstate
   ```
   The password prints in full (`-raw` prints one output without quotes), and the state file contains it. Anyone who can read the state can read the password.

3. **Try the precedence order.**
   ```bash
   TF_VAR_env=prod terraform plan
   ```
   You should see `No changes.` The environment variable is overruled by `terraform.tfvars`, which is higher up the list. Now the command line:
   ```bash
   terraform plan -var env=prod
   ```
   You should see the pet and the summary file marked `-/+ ... must be replaced`, with a `# forces replacement` comment next to the changed argument, and `Plan: 2 to add, 0 to change, 2 to destroy.` The prefix changed, a pet's name can't be edited in place, so it's replaced; the file's content includes the name, so it's replaced too. The password didn't change: nothing it depends on changed. Don't apply.

4. **Test expressions in the console.** `terraform console` is a calculator that knows your configuration and state:
   ```bash
   terraform console
   ```
   Type each line and press Enter:
   ```text
   local.prefix
   upper(var.env)
   [for t in var.teams : "${local.prefix}-${t}"]
   length(var.teams)
   random_pet.name.id
   exit
   ```
   You should see `"lab-dev"`, `"DEV"`, a list of two names, `2`, and your pet's name. Use the console whenever you're unsure what an expression gives.

5. **Break it on purpose: a bad value and a bad type.**
   ```bash
   terraform plan -var env=staging
   ```
   You should see an error box like this:
   ```text Expected output, roughly
   │ Error: Invalid value for variable
   │
   │   on variables.tf line 1:
   │    1: variable "env" {
   │     ├────────────────
   │     │ var.env is "staging"
   │
   │ env must be dev or prod.
   ```
   Read it top to bottom: what went wrong, which file and line, the value it got, and your own message. Now put `length = "two"` in `terraform.tfvars` and plan again:
   ```bash
   terraform plan
   ```
   You should see an error saying the value is invalid because `a number is required`. Remove that line again and re-run the same command to confirm `No changes.`

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add iac && git status --short && git commit -m "feat: terraform variables, locals and outputs"
   ```
   `terraform.tfvars` goes in (it holds no secrets here); `terraform.tfstate` must not appear.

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
:::details Which wins: `TF_VAR_env`, `terraform.tfvars` or `-var`?
`-var` on the command line wins over `terraform.tfvars`, which wins over `TF_VAR_env`.
:::

:::details Why did changing `env` replace the `random_pet` but not the `random_password`?
The pet's `prefix` comes from `env`, and a pet can't be renamed in place, so it must be replaced. Nothing the password uses changed, so it stays as it is in state.
:::

:::details `db_password` is sensitive. Where can you still read it in plain text?
With `terraform output -raw db_password`, and in `terraform.tfstate` (and its `.backup`). Sensitive only hides it in plan and output displays.
:::

:::details What's the difference between a variable, a local and an output?
A variable is an input someone sets from outside. A local is a private helper value computed inside the configuration. An output is a result shown after apply that other tools or configurations can read.
:::

Docs: tfvars tflocals tfoutputs tfconsole tfrandom

## Day 3: count, for_each, for expressions and data sources
Goal: Create many similar resources safely, and read existing data into a configuration.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### The problem: many of the same thing
You'll soon want one namespace per team, one VM per node, one file per host. Copy-pasting a resource block five times works until you need six. Terraform has two ways to stamp out copies from one block, and choosing the wrong one can destroy things you didn't mean to touch.

#### `count`: numbered copies
`count = 3` makes three instances of a resource, numbered from 0. Inside the block, `count.index` is the current number.

```hcl
resource "local_file" "team" {
  count    = length(var.teams)                                    # one per list item
  filename = "${path.module}/out/team-${var.teams[count.index]}.txt"
}
# addresses: local_file.team[0], local_file.team[1], local_file.team[2]
```

The danger is in those numbers. Picture three people in a queue with numbered tickets: 0 web, 1 data, 2 cache. If web leaves, everyone shuffles forward: data now holds ticket 0 and cache holds ticket 1. Terraform tracks the *tickets*, not the people. So it sees "ticket 0 changed from web to data, ticket 1 changed from data to cache, ticket 2 is gone", and replaces two files and destroys one, when you only removed one item.

#### `for_each`: named copies
`for_each` takes a map or a set of strings and makes one instance per **key**. Inside the block, `each.key` is the key and `each.value` the value (for a set, both are the same string).

```hcl
resource "local_file" "team" {
  for_each = toset(var.teams)              # toset: turn the list into a set of unique strings
  filename = "${path.module}/out/team-${each.key}.txt"
}
# addresses: local_file.team["web"], local_file.team["data"], local_file.team["cache"]
```

Now it's name badges instead of tickets. If web leaves, only `team["web"]` goes; nobody else's badge changes.

**Rule of thumb:** use `for_each` whenever the items have names. Keep `count` for "N identical things" or as an on/off switch (`count = var.enabled ? 1 : 0`). You can't use both on one resource.

#### `for` expressions: reshape data
A `for` expression builds a new list or map from an existing one, like a spreadsheet formula copied down a column:

```hcl
[for t in var.teams : upper(t)]              # list -> list:  ["WEB", "DATA"]
{for t in var.teams : t => "team-${t}"}      # list -> map:   {web = "team-web", ...}
[for t in var.teams : t if t != "data"]      # with a filter: ["web"]
```

Square brackets make a list, curly brackets make a map (with `key => value`).

#### Data sources: read, don't own
A **resource** is something Terraform creates and owns. A **data source** reads something that already exists (a file, a namespace, an existing VM image) so you can use its attributes. It never creates or changes anything, and it's read again on every plan. It's written with `data` instead of `resource` and referenced as `data.<type>.<name>`:

```hcl hosts.tf, annotated
data "local_file" "hosts" {                              # read a file Terraform doesn't own
  filename = "${path.module}/../../../infra/hosts"       # your week 8 hosts file
}

locals {
  # each line "192.168.122.11 cp1 cp.lab" becomes cp1 => 192.168.122.11
  hosts = {
    for line in compact(split("\n", data.local_file.hosts.content)) :   # split into lines, drop empty ones
    split(" ", line)[1] => split(" ", line)[0]                            # 2nd word => 1st word
  }
}
```

This assumes the file uses single spaces and has no comment lines, which is how week 8 wrote it.

#### Two habits: `fmt` and `validate`
- `terraform fmt` rewrites your files in the standard layout (aligned `=` signs, two-space indents). `-diff` shows what it changed.
- `terraform validate` checks syntax, types and references (does `data.local_file.host` exist?) without contacting any API. It can't know whether a value is *right*, only whether the file makes sense.

Run both before every commit from now on.

#### Words you just met

| Word | Plain meaning |
|---|---|
| `count` | Make N numbered copies: `res[0]`, `res[1]` |
| `for_each` | Make one copy per key of a map or set: `res["web"]` |
| `each.key`, `each.value` | The current item inside a `for_each` block |
| `toset()` | Turn a list into a set (unique, unordered) |
| `for` expression | Build a list `[...]` or map `{...}` from another collection |
| Data source | Read-only lookup of something Terraform doesn't own: `data.type.name` |
| `terraform fmt` / `validate` | Tidy the layout / check the file makes sense |

### Do
1. **Numbered copies first.** In `iac/learn/02-values`, add `teams.tf` with the `count` version of `local_file.team` (one file per team, content `team <name>`), set `teams = ["web", "data", "cache"]` in `terraform.tfvars`, and apply:
   ```bash
   cd ~/k8s-lab/iac/learn/02-values
   terraform apply
   terraform state list | grep team
   ```
   You should see `local_file.team[0]`, `local_file.team[1]` and `local_file.team[2]`.

2. **Remove the first team and read the plan.** Change `teams` to `["data", "cache"]` and plan (don't apply):
   ```bash
   terraform plan
   ```
   Look for lines starting with `#`:
   ```text Expected output, roughly
     # local_file.team[0] must be replaced
     # local_file.team[1] must be replaced
     # local_file.team[2] will be destroyed
   ```
   (You'll also see `local_file.summary` replaced, since its content lists the teams.) You removed one team and Terraform wants to touch all three files: the ticket queue shuffled forward.

3. **Switch to `for_each`.** Put `teams` back to all three, rewrite the resource with `for_each = toset(var.teams)` and `each.key` (comment out the `count` version), and apply. The plan replaces every file once, because the addresses change from `team[0]` to `team["web"]`; week 32 shows how a `moved` block avoids that. Then remove `"web"` again and plan:
   ```text Expected output, roughly
     # local_file.team["web"] will be destroyed
   ```
   Only one file goes (plus the summary). Name badges, not tickets. Put `web` back and apply.

   If a plan straight after the switch still wants to create a team file, that's a side effect of the switch: the old `team[0]` and the new `team["web"]` point at the same file, and Terraform may delete the old one after writing the new one. Apply once more and it settles.

4. **Read the hosts file with a data source.** Type `hosts.tf` from the annotated version above, and add one file per host and an output:
   ```hcl Added to iac/learn/02-values/hosts.tf
   resource "local_file" "host" {
     for_each = local.hosts                                  # a map: name => address
     filename = "${path.module}/out/hosts/${each.key}.txt"
     content  = "${each.key} ${each.value}\n"
   }

   output "hosts" {
     value = local.hosts
   }
   ```
   ```bash
   terraform apply
   terraform output hosts
   ls out/hosts/
   ```
   You should see a map like `{ "cp1" = "192.168.122.11", "lb1" = "192.168.122.10", ... }` and one file per host. If you see `Invalid index` on `split(" ", line)[1]`, a line in `infra/hosts` has only one word or an extra blank with spaces. Look at the file, where `-A` shows tabs and line ends:
   ```bash
   cat -A ~/k8s-lab/infra/hosts
   ```

5. **Break it on purpose: two mistakes `validate` catches.** Add `count = 2` to the `local_file.host` block (next to `for_each`) and run:
   ```bash
   terraform validate
   ```
   You should see `Error: Invalid combination of "count" and "for_each"`. Remove it. Now misspell the data source in the locals (`data.local_file.host` instead of `data.local_file.hosts`) and validate again: `Error: Reference to undeclared resource`, with the file and line. Fix it, then tidy and apply:
   ```bash
   terraform fmt -diff
   terraform validate && terraform apply
   ```
   `validate` should say `Success! The configuration is valid.`

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add iac && git commit -m "feat: for_each, count and a data source"
   ```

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
:::

### Check yourself
:::details Why does removing the first list item hurt with `count` but not with `for_each`?
`count` addresses instances by position, so every later item shifts to a new index and gets replaced. `for_each` addresses them by key, so removing one key touches only that instance.
:::

:::details When does Terraform read a data source, and can a data source create anything?
On every plan (and apply). No: it only reads existing things.
:::

:::details What does `terraform validate` check, and what can't it catch?
Syntax, types, and that references point at things that exist in the configuration. It doesn't contact any API, so it can't know whether a value is correct for the real world (a wrong IP, a namespace that doesn't exist).
:::

:::details When is `count` still the right choice?
For N truly identical things, or a 0-or-1 switch to turn a resource on or off.
:::

Docs: tfcount tfforeach tffor tfdata tffmt tfvalidate

## Day 4: The kubernetes provider on lab-k3s
Goal: Manage a namespace and a ConfigMap on lab-k3s with Terraform, read existing objects with data sources, and see how Terraform reacts to changes made with kubectl.

:::note
**Outside reading needed today: none,** with one thing to look up in the Terraform Registry: the current major version of the `hashicorp/kubernetes` and `hashicorp/helm` providers (step 1 says how and what to do if it differs from this page).
:::

### Learn (20 min)

#### Same Terraform, different provider
Nothing about Terraform changes today. You swap the `local` provider (which talks to your disk) for the `kubernetes` provider (which talks to a Kubernetes API server, like `kubectl` does). The plan, the state and the loop are exactly as on Days 1 to 3. That's the point of providers: learn the loop once, use it on any API.

#### Pointing the provider at the right cluster
The kubernetes provider reads your kubeconfig, the same file kubectl uses. You have two clusters in it, and one day the *current* context will be the wrong one. So you always name the context explicitly:

```hcl providers.tf, annotated
terraform {
  required_version = ">= 1.6"
  required_providers {
    kubernetes = {
      source  = "hashicorp/kubernetes"
      version = "~> 3.0"           # the major version you checked in the Registry
    }
    helm = {
      source  = "hashicorp/helm"   # used on Day 5; declared now so init gets it once
      version = "~> 3.0"
    }
  }
}

provider "kubernetes" {            # a provider block configures the plugin
  config_path    = var.kubeconfig  # which kubeconfig file
  config_context = var.context     # which context in it: never rely on "current"
}

provider "helm" {
  kubernetes = {                   # helm provider v3: an attribute with "=", not a nested block
    config_path    = var.kubeconfig
    config_context = var.context
  }
}
```

#### How Kubernetes objects look in HCL
The provider's resources mirror the YAML you know, with two differences:
- **Names carry the API version**: `kubernetes_namespace_v1`, `kubernetes_config_map_v1`, `kubernetes_resource_quota_v1`. Older unversioned names (`kubernetes_namespace`) are deprecated; old blog posts use them.
- **Nested sections are blocks, and blocks are lists.** `metadata { ... }` is written like a block, but Terraform stores it as a list with one item. So to read the name you write `kubernetes_namespace_v1.demo.metadata[0].name`, with the `[0]`.

```hcl YAML you know -> HCL
# apiVersion: v1                       resource "kubernetes_config_map_v1" "settings" {
# kind: ConfigMap                        metadata {
# metadata:                                name      = "settings"
#   name: settings                         namespace = kubernetes_namespace_v1.demo.metadata[0].name
#   namespace: tf-demo                   }
# data:                                  data = {
#   GREETING: hello                        GREETING = var.greeting
#                                          }
#                                        }
```

Using `kubernetes_namespace_v1.demo.metadata[0].name` instead of typing `"tf-demo"` creates a reference, so Terraform creates the namespace first and deletes it last.

#### What Terraform sees, and what it doesn't
Terraform manages only what's in its state, and only the attributes it tracks:
- change a value Terraform set (`kubectl patch` the `GREETING` key) and the next plan offers to put it back;
- add a key to a map Terraform owns (the ConfigMap's `data`) and the plan offers to remove it, because it owns the whole map;
- create a *different* object by hand (a second ConfigMap in `tf-demo`) and Terraform never mentions it.

Unlike Argo CD, Terraform doesn't watch. It only looks when you run `plan`. Drift sits there until someone does.

#### One owner per object
Since week 27, apps on lab-k3s belong to Argo CD. If Terraform and Argo CD both managed the same Deployment, each would undo the other's changes forever, like two thermostats in one room. So Terraform gets namespaces of its own (`tf-demo` and `team-*`), and Argo CD keeps its own. In phase 8 Terraform's real job is the layer *below* Kubernetes (VMs, networks), and today is practice.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Provider block | `provider "name" { ... }`: settings for one plugin, such as which cluster |
| `config_context` | Which kubeconfig context the provider uses |
| `_v1` resource names | Versioned resource types matching the Kubernetes API version |
| `metadata[0]` | Blocks are stored as lists, so you index the first (only) item |
| `file()` | Read a file from disk into a string |
| Drift | Reality changed behind Terraform's back; seen at the next plan |

### Do
1. **Write the providers file.** Check the current major versions first: on the Terraform Registry, open `hashicorp/kubernetes` and `hashicorp/helm` and note the latest version of each. This page uses `~> 3.0` for both. If the kubernetes provider's latest is still `2.x` when you read this, use `~> 2.N` with that minor number (the `_v1` resources and the block syntax are the same). The helm provider's syntax in this page is the 3.x syntax. Type `iac/learn/03-lab-k3s/providers.tf` from the annotated version.

2. **Write the configuration.** In `iac/learn/03-lab-k3s/main.tf` add:
   - variables `kubeconfig` (default `"~/.kube/config"`), `context` (default `"lab-k3s"`) and `greeting` (default `"hello"`);
   - a local `labels` map with `"app.kubernetes.io/managed-by" = "terraform"`;
   - a namespace `tf-demo` and a ConfigMap `settings` in it, both labelled, with a `GREETING` key from the variable and an `app.properties` key loaded with `file("${path.module}/files/app.properties")`;
   - a data source `kubernetes_service_v1` for `traefik` in `kube-system`, and an output with its load balancer address.

   The reference is below; try first.

3. **Apply and check from both sides.**
   ```bash
   cd ~/k8s-lab/iac/learn/03-lab-k3s
   mkdir -p files && printf 'mode=demo\nlevel=info\n' > files/app.properties
   terraform init && terraform apply
   ```
   You should see `init` install both providers and `Plan: 2 to add` (the data source is read, not added). After `yes`:
   ```bash
   kubectl --context lab-k3s -n tf-demo get configmap settings -o yaml
   terraform state list
   terraform output traefik_ip
   ```
   You should see the ConfigMap with your two keys and the `managed-by: terraform` label; a state list of `data.kubernetes_service_v1.traefik`, `kubernetes_config_map_v1.settings` and `kubernetes_namespace_v1.demo`; and your host's IP (K3s's built-in load balancer gives Traefik the node's address). `"none"` means the lookup found no address.

4. **An in-place update.** Set `greeting = "hello from week 31"` in `terraform.tfvars` and plan:
   ```bash
   terraform plan
   ```
   ```text Expected output, roughly
     # kubernetes_config_map_v1.settings will be updated in-place
     ~ resource "kubernetes_config_map_v1" "settings" {
         ~ data = {
             ~ "GREETING"       = "hello" -> "hello from week 31"
               # (1 unchanged element hidden)
           }
       }
   Plan: 0 to add, 1 to change, 0 to destroy.
   ```
   `~` means changed in place: the ConfigMap is updated, not deleted and recreated. Apply it.

5. **Break it on purpose: drift, three ways.**
   First, change a value Terraform owns:
   ```bash
   kubectl --context lab-k3s -n tf-demo patch configmap settings --type merge -p '{"data":{"GREETING":"changed by hand"}}'
   terraform plan
   ```
   You should see `~ "GREETING" = "changed by hand" -> "hello from week 31"`: Terraform offers to put it back. Second, add a key Terraform never set:
   ```bash
   kubectl --context lab-k3s -n tf-demo patch configmap settings --type merge -p '{"data":{"EXTRA":"x"}}'
   terraform plan
   ```
   You should see `- "EXTRA" = "x" -> null` as well: the provider owns the whole `data` map, so anything extra is drift. Third, make an object Terraform doesn't know:
   ```bash
   kubectl --context lab-k3s -n tf-demo create configmap handmade --from-literal=a=b
   terraform plan
   ```
   The plan doesn't mention `handmade` at all. Finally, the wrong context:
   ```bash
   terraform plan -var context=does-not-exist
   ```
   You should see an error from the provider saying the context was not found. Now clean up. Apply puts the ConfigMap back and removes `EXTRA`; then delete the hand-made one:
   ```bash
   terraform apply
   kubectl --context lab-k3s -n tf-demo delete configmap handmade
   ```

6. **Commit.**
   ```bash
   cd ~/k8s-lab && terraform -chdir=iac/learn/03-lab-k3s fmt && git add iac && git commit -m "feat: terraform kubernetes provider on lab-k3s"
   ```
   `-chdir=` runs a Terraform command as if you were in that folder.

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
`try(a, b)` returns `a`, or `b` if evaluating `a` fails (for example because the Service has no address yet).
:::

### Check yourself
:::details Why set `config_context` in the provider instead of relying on the current context?
The current context changes whenever you or a script runs `kubectl config use-context`. Naming it in the provider means Terraform can never be pointed at lab-kubeadm by accident.
:::

:::details Which kubectl change did Terraform want to revert, and which change would it never notice?
It reverted the changed `GREETING` and removed the extra `EXTRA` key, because it owns the ConfigMap's whole `data` map. It never noticed the separate `handmade` ConfigMap, because that isn't in its state.
:::

:::details Why must Terraform and Argo CD never manage the same object?
Each would treat the other's changes as drift and undo them, forever.
:::

:::details Why `metadata[0].name` and not `metadata.name`?
The provider stores nested blocks as lists, even when there's only one, so you pick the first item.
:::

Docs: tfk8sprov tfprov tfreqprov tfversions

## Day 5: The helm provider
Goal: Install, upgrade and remove a Helm release with Terraform, and learn where the helm provider's view of the world ends.

:::note
**Outside reading needed today: none.** Everything you need is on this page. If an example you find elsewhere uses `set { ... }` blocks, it was written for the older helm provider 2.x; this page explains the difference.
:::

### Learn (20 min)

#### Terraform driving Helm
You've used Helm since week 2: a **chart** is a package of templated Kubernetes manifests, **values** fill in the templates, and a **release** is one installed copy with a name, in a namespace, with a revision history. The `helm_release` resource is Terraform doing `helm install` and `helm upgrade` for you. The release is recorded in the cluster in the normal way, so `helm list` and `helm history` still work, and Terraform's state records what you asked for: chart, version and values.

```hcl podinfo.tf, annotated
resource "helm_release" "podinfo" {
  name       = "podinfo"                                   # the release name (helm list shows it)
  namespace  = kubernetes_namespace_v1.demo.metadata[0].name   # a reference: namespace first
  repository = "https://stefanprodan.github.io/podinfo"    # chart repository URL, no "helm repo add" needed
  chart      = "podinfo"                                   # chart name in that repository
  version    = var.podinfo_version                         # pinned chart version: no surprise upgrades

  values = [yamlencode({          # values as a list of YAML documents; yamlencode turns HCL into YAML
    replicaCount = 2
    ui = {
      message = "Deployed by Terraform"
    }
  })]

  set = [                         # helm provider 3.x: a list attribute with "=", one object per key
    {
      name  = "resources.requests.cpu"   # dotted path into the values, like helm --set
      value = "50m"
    }
  ]
}
```

#### Provider version 2 vs 3: why old examples look different
Version 3 of the helm provider (2025) changed some nested *blocks* into *attributes*. You'll see both forms online:

```hcl
# helm provider 2.x (old)                 # helm provider 3.x (this course)
provider "helm" {                          provider "helm" {
  kubernetes {                               kubernetes = {
    config_path = "~/.kube/config"             config_path = "~/.kube/config"
  }                                          }
}                                          }

set {                                      set = [
  name  = "replicaCount"                     { name = "replicaCount", value = "2" }
  value = "2"                              ]
}
```

The difference is the `=`. A block (`name { }`) can be repeated; an attribute (`name = ...`) is a single value, here a list of objects. Using the old form with a 3.x provider gives an error like `Unsupported block type`. Always follow the docs for the version you pinned.

#### `values` or `set`?
`values` with `yamlencode` is best for structured settings: it reads like a values file. `set` is handy for single keys, especially ones built from other resources. Both end up merged into the release's values.

#### Where the provider's view ends
The provider compares **the release**: its chart, version and values. It does not, with default settings, look inside at the Deployment the chart created. So if someone runs `kubectl scale deploy/podinfo --replicas=5`, the release's values haven't changed, and `terraform plan` says `No changes.` That's a real gap. Argo CD's self-heal watches the live objects and would catch it, which is one reason apps are better left to Argo CD and Terraform is better kept for the infrastructure below.

```text
terraform state:  chart=podinfo version=6.x.y values={replicaCount: 2, ...}
                        |  compared on every plan
helm release:     revision 2, same chart/version/values        <- Terraform sees this
                        |  helm rendered
Deployment:       replicas: 5 (changed by kubectl)             <- Terraform doesn't look here
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| `helm_release` | A Terraform resource that installs and upgrades one Helm release |
| `yamlencode()` | Turn an HCL value into a YAML string |
| `set` | Set one chart value by its dotted path |
| Block vs attribute | `name { }` (block) vs `name = ...` (attribute); helm 3.x moved some blocks to attributes |
| Revision | One numbered version of a release; each upgrade adds one |

### Do
1. **Pick a chart version.** You added this repository in week 2:
   ```bash
   helm repo add podinfo https://stefanprodan.github.io/podinfo 2>/dev/null; helm repo update
   helm search repo podinfo/podinfo --versions | head -5
   ```
   You should see a table with the newest versions first. Pick the top `CHART VERSION` and note it.

2. **Write the release.** In `iac/learn/03-lab-k3s/podinfo.tf`, add a `podinfo_version` variable (string, no default) and the `helm_release` from the annotated version. Add `podinfo_version = "<the version you picked>"` to `terraform.tfvars`.

3. **Apply and check from the Helm side.**
   ```bash
   cd ~/k8s-lab/iac/learn/03-lab-k3s
   terraform apply
   helm --kube-context lab-k3s -n tf-demo list
   helm --kube-context lab-k3s -n tf-demo history podinfo
   ```
   You should see `Plan: 1 to add`, then after a short wait `Apply complete!`. `helm list` shows `podinfo` with status `deployed` and your chart version, and `history` shows revision 1. If `init` is needed again it will tell you; you declared the helm provider on Day 4, so it should already be installed. Now ask the app itself:
   ```bash
   kubectl --context lab-k3s -n tf-demo port-forward svc/podinfo 9898:9898 &
   sleep 2; curl -s localhost:9898 | jq .message; kill %1
   ```
   You should see `"Deployed by Terraform"`. The `&` runs the port-forward in the background and `kill %1` stops it.

4. **Upgrade through Terraform.** Change `ui.message` to something else and plan:
   ```bash
   terraform plan
   ```
   You should see `helm_release.podinfo will be updated in-place` with a `~ values` change showing the old and new YAML. Apply, then look at the history:
   ```bash
   terraform apply
   helm --kube-context lab-k3s -n tf-demo history podinfo
   ```
   You should see revision 2, `deployed`, and revision 1 `superseded`. Terraform ran a `helm upgrade`.

5. **Break it on purpose: a version that doesn't exist, and a change it can't see.**
   ```bash
   terraform apply -var podinfo_version=0.0.1
   ```
   You should see an error like `chart "podinfo" version "0.0.1" not found in https://stefanprodan.github.io/podinfo repository`, either straight away in the plan or after you type `yes`, depending on the provider version. The release is unchanged. Check, and plan again to confirm the configuration still says your real version and nothing is pending:
   ```bash
   helm --kube-context lab-k3s -n tf-demo history podinfo
   terraform plan
   ```

   Now change something inside the release:
   ```bash
   kubectl --context lab-k3s -n tf-demo scale deploy/podinfo --replicas=5
   terraform plan
   ```
   You should see `No changes. Your infrastructure matches the configuration.`, even though 5 pods are running and your values say 2. Write in `notes/week-31.md`: what Terraform compares for a release, and what it missed. Then set it back:
   ```bash
   kubectl --context lab-k3s -n tf-demo scale deploy/podinfo --replicas=2
   ```

6. **Commit.**
   ```bash
   cd ~/k8s-lab && terraform -chdir=iac/learn/03-lab-k3s fmt && git add iac && git commit -m "feat: podinfo helm release managed by terraform"
   ```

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
podinfo_version = "6.x.y" # replace with the version you picked
```
With default settings, `terraform plan` reports no changes after `kubectl scale`, because the release's values didn't change. The namespace reference makes Terraform create `tf-demo` before the release and destroy the release before the namespace.
:::

### Check yourself
:::details What does Terraform compare for a `helm_release`, and what does it ignore?
It compares the release's chart, version and values with what you configured. With default settings it ignores the live objects the chart created, so a `kubectl scale` goes unnoticed.
:::

:::details Why pin the chart `version` instead of taking the latest?
So a new chart release never arrives without you seeing it in a plan first. An unpinned chart could upgrade on any apply, for reasons unrelated to your change.
:::

:::details What changed between version 2 and version 3 of the helm provider syntax?
Some nested blocks became attributes: `kubernetes { }` became `kubernetes = { }`, and repeated `set { }` blocks became one `set = [ {...}, {...} ]` list.
:::

:::details Why did the failed apply with version 0.0.1 leave the release unchanged?
Helm couldn't download the chart, so no upgrade happened. Terraform reports the error and doesn't record a change in state.
:::

Docs: tfhelmprov tfhelmrel helmv3

## Day 6 (weekend): Team namespaces from one map, saved plans, rebuild
Goal: Build a small but realistic configuration that creates namespaces with quotas for several teams from one variable, apply it from a saved plan, and prove you can destroy and rebuild it. Allow about 3 hours.

:::note
**Outside reading needed today: none.** Each task has a time box and a worked answer after the list. Try each task yourself before opening its answer.
:::

### Learn (15 min)

#### A map of objects: one variable, many teams
"Many similar things with different settings" is the most common shape in real Terraform. You describe it as a **map of objects**: each key is a name, each value is a little record with fixed fields:

```hcl
variable "teams" {
  type = map(object({        # keys are team names; each value has these three fields
    cpu    = string          # e.g. "2"
    memory = string          # e.g. "2Gi"
    pods   = number          # e.g. 20
  }))
}
```

and `terraform.tfvars` sets the values:

```hcl terraform.tfvars
teams = {
  web  = { cpu = "2", memory = "2Gi", pods = 20 }
  data = { cpu = "1", memory = "4Gi", pods = 10 }
}
```

`for_each = var.teams` then gives you, inside the block, `each.key` (`"web"`) and `each.value.cpu` (`"2"`). Adding a team is one line in `terraform.tfvars`; nothing else changes. Because it's `for_each`, removing a team touches only that team.

#### A ResourceQuota, briefly
A **ResourceQuota** (week 3) is a spending limit for a namespace: the total CPU and memory all pods may *request*, and how many pods may exist. Once a namespace has a quota on `requests.cpu` and `requests.memory`, every new pod there must state its requests, and a pod that would push the total over the limit is refused at creation time.

#### Saved plans: what was reviewed is what gets applied
Normally `terraform apply` makes a fresh plan and asks you to confirm. In a team, that's a problem: the plan someone reviewed this morning may not be the plan that runs this afternoon (the code or the real world changed in between). A **saved plan** fixes that:

```bash
terraform plan -out=tfplan     # writes the exact actions to a file
terraform show tfplan          # anyone can read it (review)
terraform apply tfplan         # applies exactly that, no second prompt
```

`apply tfplan` doesn't ask "yes?" because the review *was* the confirmation. And if the state changed since the plan was made (someone else applied), Terraform refuses: the plan is **stale**. CI pipelines work this way. A saved plan can contain sensitive values, which is why `.gitignore` excludes it.

#### Destroy and rebuild: the honest test
`terraform destroy` followed by `terraform apply` is the cheapest way to prove that your code, not your memory or some hand-made change, describes the system. It's week 30's rebuild idea, one layer down.

#### Words you just met

| Word | Plain meaning |
|---|---|
| `map(object({...}))` | A set of named records, each with the same fields |
| ResourceQuota | A namespace's limit on total requests and object counts |
| Saved plan | A plan written to a file with `-out`, applied exactly as written |
| Stale plan | A saved plan that no longer matches state; Terraform refuses it |

### Do
Write the start time of each task in `notes/week-31.md`.

1. **Clean up Days 4 and 5 (10 min).**
   ```bash
   cd ~/k8s-lab/iac/learn/03-lab-k3s
   terraform destroy
   kubectl --context lab-k3s get ns tf-demo
   ```
   You should see `Plan: 0 to add, 0 to change, 3 to destroy.` (namespace, ConfigMap, Helm release), then `Destroy complete!`, then `Error from server (NotFound): namespaces "tf-demo" not found`. Notice the order in the output: the release and ConfigMap go before the namespace, thanks to the references.

2. **Write the teams configuration (60 min).** In `iac/learn/04-teams/`:
   - `providers.tf`: copy it from `03-lab-k3s`, drop the `helm` parts, and add the `kubeconfig` and `context` variable blocks (from `03-lab-k3s/main.tf`);
   - `main.tf`: the `teams` variable from Learn; a local `labels` map with `"app.kubernetes.io/managed-by" = "terraform"`; and with `for_each = var.teams`, a namespace `team-<name>`, a `kubernetes_resource_quota_v1` named `quota` and a ConfigMap `team-info` per team; an output mapping each team to its namespace name;
   - `terraform.tfvars`: three teams, `web`, `data` and `ml`, with different quotas.

   Hint for the quota: its `spec` has a `hard` map with keys `"requests.cpu"`, `"requests.memory"` and `pods`.

3. **Plan to a file, read it, apply it (20 min).**
   ```bash
   cd ~/k8s-lab/iac/learn/04-teams
   terraform init && terraform fmt && terraform validate
   terraform plan -out=tfplan
   terraform show tfplan | less          # q to quit
   terraform apply tfplan
   kubectl --context lab-k3s get ns -l app.kubernetes.io/managed-by=terraform
   kubectl --context lab-k3s describe quota -n team-ml
   ```
   You should see `Plan: 9 to add` and `Saved the plan to: tfplan`; `apply tfplan` runs with no prompt and ends `Resources: 9 added`. Then three `team-*` namespaces, and the `team-ml` quota with `Used 0` against your limits.

4. **Change one team, remove another (20 min).** Raise `data`'s memory and delete the `ml` line, then plan:
   ```bash
   terraform plan
   ```
   Before reading the answer, predict how many resources change and how many are destroyed. Then apply it:
   ```bash
   terraform apply
   ```

5. **Break it on purpose: a stale plan, and the quota (25 min).** A saved plan with nothing in it may not change the state, so first give it something to do: change `web`'s `pods` to `25` in `terraform.tfvars`. Then:
   ```bash
   terraform plan -out=tfplan && terraform apply tfplan
   terraform apply tfplan
   ```
   The first apply works. The second is refused: something like `Error: Saved plan is stale ... the state was changed by another operation after the plan was created`. A plan is good for one use, against the state it was made from.

   Now the quota. Ask for more CPU than `team-data` allows:
   ```bash
   kubectl --context lab-k3s -n team-data run big --image=docker.io/library/nginx:stable \
     --overrides='{"spec":{"containers":[{"name":"big","image":"docker.io/library/nginx:stable","resources":{"requests":{"cpu":"64","memory":"64Mi"}}}]}}'
   ```
   You should see `Error from server (Forbidden): pods "big" is forbidden: exceeded quota: quota, requested: requests.cpu=64, used: requests.cpu=0, limited: requests.cpu=1`. Read it left to right: which quota, what you asked, what's used, what's allowed. (If you leave the memory request out, the error is different: `must specify requests.memory`, because a quota on memory requires every pod to state one.)

6. **Destroy and rebuild, timed (20 min).**
   ```bash
   time terraform destroy -auto-approve
   time sh -c 'terraform plan -out=tfplan && terraform apply tfplan'
   ```
   `-auto-approve` skips the prompt; use it only in a lab like this. `time` prints how long each took (`real` is the wall-clock time). You should see everything destroyed and rebuilt, probably in under a minute each. Then write `notes/week-31.md`: the core loop, count versus for_each, what Terraform noticed and didn't notice on lab-k3s, the two times, and questions for next week.

7. **Merge (15 min).**
   ```bash
   cd ~/k8s-lab && git add . && git status --short
   git commit -m "feat: team namespaces with terraform, week 31 notes"
   git push -u origin phase-08/week-31-terraform
   gh pr create --fill --base main && gh pr checks --watch && gh pr merge --merge
   ```
   `git status --short` must not show `tfplan` or any `.tfstate`. The `validate` check from week 29 runs on this pull request too: kubeconform only renders Kustomize folders and gitleaks only looks for secrets, so your `.tf` files pass as long as they hold none. **Leave the `team-*` namespaces running**: week 32 moves their state into lab-k3s.

:::details Worked answer: task 2, the teams configuration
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
    labels = merge(local.labels, { "lab.example/team" = each.key })   # merge: combine two maps
  }
}

resource "kubernetes_resource_quota_v1" "team" {
  for_each = var.teams
  metadata {
    name      = "quota"
    namespace = kubernetes_namespace_v1.team[each.key].metadata[0].name   # same key, other resource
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
The key idea: `kubernetes_namespace_v1.team[each.key]` picks the namespace with the *same key* as the current quota, so each team's objects are linked to that team's namespace. Three resources times three teams is nine resources.
:::

:::details Worked answer: task 4, the plan for one change and one removal
`1 to change` (the `data` quota, updated in place with `~`) and `3 to destroy` (the `ml` namespace, quota and ConfigMap). Nothing for `web` appears. That's `for_each` doing its job. Note that deleting a namespace deletes everything in it, including pods you started there by hand.
:::

:::details Stuck? Reference: what goes in providers.tf for 04-teams
The `terraform` block with only the kubernetes provider, the `provider "kubernetes"` block with `config_path = var.kubeconfig` and `config_context = var.context`, and the two variable blocks with defaults `"~/.kube/config"` and `"lab-k3s"`.
:::

### Check yourself
:::details Why does `terraform apply tfplan` not ask for confirmation, and why is that safe?
Reviewing the saved plan was the confirmation, and Terraform applies exactly that plan or nothing: if the state changed since, it refuses the plan as stale.
:::

:::details After changing one team's quota, how many resources did the plan touch?
One changed in place (that team's quota). Removing a team destroyed that team's three resources. Other teams weren't touched.
:::

:::details Why did the oversized pod fail at creation instead of sitting in Pending?
Quota is checked by the API server when the pod is created. A pod that would exceed it is refused outright, unlike a pod that fits the quota but not on any node, which stays Pending.
:::

:::details How long did a full destroy and rebuild take, and what would make it faster?
Your measured times; usually seconds, dominated by namespace deletion. Fewer objects or a faster API won't matter much here; for VMs in week 34 the times get much longer.
:::

Docs: tfplan tfapply tfshow tfdestroy tfforeach
