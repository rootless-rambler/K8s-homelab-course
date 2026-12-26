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
You work on `iac/learn/04-teams` from last Sunday, so the `team-*` namespaces should still be on lab-k3s. If you destroyed them, apply that configuration again first:

```bash
cd ~/k8s-lab/iac/learn/04-teams && terraform apply
```

Each day has the same shape as before: **Learn** (read it first), **Do** (steps with what you should see), **Check yourself**. If a day needs you to read something on another website, a box at the top of that day says so in bold.

### What you'll have by Sunday
- State for `04-teams` in a Secret in the `tfstate` namespace on lab-k3s, with locking you've seen working and a backup procedure.
- Refactors done with `moved`, `import` and `removed` blocks, and notes on when the `terraform state` commands are still the right tool.
- `iac/modules/app-namespace`, tagged `app-namespace-v0.1.0` and `v0.2.0`, used from a git ref.

## Day 1: Inside the state file
Goal: Know what the state records, read it with the right commands, and see what goes wrong when it's missing.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### The problem: Terraform has no eyes, only a notebook
Last week you wrote `teams = { web = ..., data = ..., ml = ... }` and Terraform made nine objects on lab-k3s. Now ask yourself: how does Terraform know, a week later, that the namespace `team-web` on the cluster is *its* `team-web`, and not one someone else made by hand? The cluster doesn't say "Terraform made this". Terraform needs its own record.

That record is the **state file**, `terraform.tfstate`. It's a JSON file that says, for every resource in your code, "this line of code is that real object over there, and the last time I looked it had these settings".

#### The cloakroom ticket
Think of a cloakroom at a concert. You hand over your coat and get ticket 47. Later you hand back ticket 47 and get *your* coat, not any coat.
- Your `.tf` code is the list of coats you want to have stored.
- The real objects on the cluster are the coats on the rail.
- The state file is the book of tickets: "ticket 47 = the blue coat on hook 12".

Lose the ticket book and the coats are still on the rail, but nobody can say which is whose. That is exactly what losing state feels like, and you'll do it on purpose in step 4. Where the analogy breaks: the cloakroom never changes your coat. Terraform does change objects, and it uses the notes in the book to decide what to change.

#### What one entry looks like
Each resource in your code has an **address**: its type, its name and, for `for_each`, its key. The state maps that address to a real object's ID and the attributes Terraform last saw.

```text One state entry, simplified
address:  kubernetes_namespace_v1.team["web"]      <- the line in your code
id:       team-web                                 <- the real object
attributes (last seen):
  metadata.name             = "team-web"
  metadata.labels           = { app.kubernetes.io/managed-by = "terraform", ... }
  metadata.uid              = "6f1c..."            <- set by Kubernetes, not by you
  metadata.resource_version = "48211"
```

#### How a plan uses it, step by step
1. **Read the code**: "I want namespaces web, data, ml".
2. **Read the state**: "I created these three, with IDs team-web, team-data, team-ml".
3. **Refresh**: ask the cluster about each ID in the state. "Does team-web still exist? What are its labels now?"
4. **Compare** code with the refreshed picture and print the difference as a plan.

Notice step 3 only asks about objects already in the state. Terraform never goes looking for objects it doesn't know about. That's why a missing state means "create everything".

#### Two counters that protect you
At the top of the state file sit two fields:
- `serial`: a number that goes up by one every time the state is written. Terraform uses it to spot an older copy trying to overwrite a newer one.
- `lineage`: a random ID created when the state is first made. Two states with different lineages are two different histories, and Terraform refuses to overwrite one with the other. This stops you pushing the state of project A on top of project B.

#### Why it never goes into git
The state stores **every** attribute in plain text, including passwords and tokens (you'll see one on Day 4). And it goes stale the moment someone else applies. Your `.gitignore` from week 31 already keeps it out. Losing a `.tf` file is a nuisance, because git has a copy. Losing state is a real problem, because only Terraform had that map.

#### The read-only commands
Don't open the JSON in an editor to change it. Read it with these:

```bash Reading state safely
terraform state list                       # every address, one per line
terraform state show 'ADDRESS'             # all attributes of one object
terraform show                             # the whole state, human-readable
terraform state pull                       # the raw JSON, to pipe into jq
```

The single quotes matter: `["web"]` contains brackets and double quotes, which the shell would otherwise eat.

#### Words you just met

| Word | Plain meaning |
|---|---|
| State | Terraform's notebook: which code line is which real object |
| Resource address | The name of a resource in code, such as `kubernetes_namespace_v1.team["web"]` |
| Refresh | Terraform asking the real system about each object in its state |
| serial | Write counter on the state; goes up by one per write |
| lineage | Random ID for one state's whole history |
| `jq` | A command-line tool that picks fields out of JSON |

### Do
1. **Start the branch and list the state.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-08/week-32-state-modules
   cd iac/learn/04-teams
   terraform state list
   ```
   You should see nine lines, three per team:
   ```text Expected output, roughly
   kubernetes_config_map_v1.info["data"]
   kubernetes_config_map_v1.info["ml"]
   kubernetes_config_map_v1.info["web"]
   kubernetes_namespace_v1.team["data"]
   kubernetes_namespace_v1.team["ml"]
   kubernetes_namespace_v1.team["web"]
   kubernetes_resource_quota_v1.team["data"]
   kubernetes_resource_quota_v1.team["ml"]
   kubernetes_resource_quota_v1.team["web"]
   ```
   If it prints nothing, you destroyed the teams last week: run `terraform apply` first. If `jq` is missing for the next step, install it:
   ```bash
   sudo dnf install -y jq
   ```

2. **Look at one object and at the whole file.**
   ```bash
   terraform state show 'kubernetes_namespace_v1.team["web"]'
   terraform show | head -40
   terraform state pull | jq '{version, terraform_version, serial, lineage, resources: (.resources | length)}'
   ```
   The last command prints something like:
   ```text Expected output, roughly
   {
     "version": 4,
     "terraform_version": "1.14.2",
     "serial": 7,
     "lineage": "1b7d3c2e-...",
     "resources": 3
   }
   ```
   How to read it: `version` is the state file format, not your Terraform version. `resources` is **3**, not 9, because the JSON has one entry per resource *block*, and each block holds its three `for_each` instances inside. Write down the `serial`.

3. **Watch `serial` go up.** Change one team's `pods` in `terraform.tfvars` (for example `ml` from 10 to 12), then:
   ```bash
   terraform apply            # read the plan: 1 to change; type yes
   terraform state pull | jq .serial
   ```
   You should see the serial one higher than before (or two, if the refresh also saved changes). Then find the attributes you never wrote yourself:
   ```bash
   terraform state show 'kubernetes_config_map_v1.info["web"]'
   ```
   Look for `uid`, `resource_version` and `generation` under `metadata`. Kubernetes set those. Terraform recorded them anyway, which is why state is a full copy of the object, not just your code.

4. **Break it: lose the notebook.**
   ```bash
   mv terraform.tfstate /tmp/teams.tfstate
   terraform plan             # read the summary line
   ```
   You should see `Plan: 9 to add, 0 to change, 0 to destroy.` Terraform has forgotten everything and wants to create the nine objects that already exist. Now try it:
   ```bash
   terraform apply            # type yes
   ```
   You should see errors like `namespaces "team-web" already exists`, one per namespace. The quotas and ConfigMaps aren't even attempted, because they need the namespaces first. Put the notebook back and check it's whole again:
   ```bash
   mv /tmp/teams.tfstate terraform.tfstate     # overwrites the new, nearly empty state the failed apply wrote
   terraform plan
   ```
   You should see `No changes. Your infrastructure matches the configuration.` What this teaches: the objects were never in danger here, but Terraform was blind without its state. If the failed apply had managed to create something, the restored state wouldn't know about it, and you'd delete it with kubectl or import it (Day 3).

5. **Write it down.** In `notes/week-32.md`, write two or three sentences: what losing state would cost on a real platform with hundreds of objects, and why "just import everything again" doesn't scale (every object needs its exact ID, and you must still write matching code for each).

6. **Commit the notes and the tfvars change.**
   ```bash
   cd ~/k8s-lab && git add notes iac && git status     # check no *.tfstate file is listed
   git commit -m "notes: terraform state basics"
   ```

### Check yourself

:::details What is a resource address, and what does the state map it to?
The address is the resource's name in code: type, name and key, such as `kubernetes_namespace_v1.team["web"]`. The state maps it to the real object's ID (`team-web`) and the attributes Terraform last saw.
:::

:::details What do `serial` and `lineage` protect against?
`serial` stops an older copy of the state overwriting a newer one. `lineage` stops a state from one project or history overwriting a different one.
:::

:::details Why is a lost state worse than a lost `.tf` file that's still in git?
Git has the code, so you just check it out again. Nothing else has the map from code to real objects, so Terraform plans to create everything again and fails on objects that already exist.
:::

:::details Why did `jq` say 3 resources when `state list` showed 9?
The JSON stores one entry per resource block, with the `for_each` instances nested inside it. `state list` prints every instance.
:::

Docs: tfstate tfstatecmd tfshow

## Day 2: Remote state on lab-k3s with locking
Goal: Move the state into a Secret on lab-k3s with the kubernetes backend, and prove that two runs can't write it at once.

:::note
**Outside reading needed today: none.** The settings you need are explained below. The HashiCorp page on the kubernetes backend at the bottom is an optional reference.
:::

### Learn (25 min)

#### The problem: one notebook on one laptop
Yesterday's state is a file in `iac/learn/04-teams`. That works while you are the only person, on the only machine, running one command at a time. Break any of those and it goes wrong:
- A second machine (or a CI job) has no copy, so it thinks nothing exists.
- Two runs at once both read serial 7, both change things, and the second write throws away the first one's notes.
- Your disk dies and the notebook goes with it.

A **backend** is the setting that decides where state lives. The default is `local` (a file). A remote backend keeps the state somewhere shared and adds a **lock**, so only one run at a time can write.

#### The library book
Remote state is a library book instead of a notebook in your bag. Anyone with a library card can read it. To write in it you must check it out at the desk, and while it's checked out to you nobody else can take it. When you return it, the next person can. That desk record is the lock. Where it breaks: a library chases you when you forget to return a book. Terraform can't. If a run crashes while holding the lock, the lock stays until a human releases it (step 5).

#### Why the kubernetes backend
Two options fit this lab. MinIO on lab-k3s with the `s3` backend is closest to cloud practice, but it's one more service to run, with its own credentials, endpoint and backups. The `kubernetes` backend is built into Terraform and OpenTofu, needs nothing extra, and uses the kubeconfig and RBAC you already have. This course uses it.

How it stores things:

```text The kubernetes backend on lab-k3s
namespace tfstate
  Secret tfstate-default-teams        <- the state, gzipped, under the key "tfstate"
          │          │
          │          └─ your secret_suffix
          └─ the workspace name ("default" unless you use workspaces)
  Lease  lock-tfstate-default-teams   <- the lock; only exists or has a holder during a run
```

A **Lease** is a small Kubernetes object (API group `coordination.k8s.io`) whose job is "who holds this right now?". Kubernetes uses Leases for leader election; the backend borrows the same idea. Very large states may be split across several Secrets in recent versions.

The costs, so you choose knowingly: anyone who can read Secrets in `tfstate` can read every state and every password in it; state is only as available as lab-k3s; and you back it up yourself. The upside for week 34: state lives *outside* lab-iac, the cluster you'll build, so destroying lab-iac can never take its own notebook with it.

#### The backend block, annotated

```hcl iac/learn/04-teams/backend.tf, annotated
terraform {
  backend "kubernetes" {             # the backend type
    secret_suffix  = "teams"         # becomes the end of the Secret name: tfstate-default-teams
    namespace      = "tfstate"       # where the Secret and Lease live
    config_path    = "~/.kube/config"  # which kubeconfig file to use
    config_context = "lab-k3s"       # which context in it, so it never writes to the wrong cluster
  }
}
```

One rule surprises everyone: **backend blocks can't use variables or locals.** Every value must be typed literally, because Terraform needs the backend before it reads anything else. With many folders that means a lot of copy-paste. Next week Terragrunt fixes exactly this.

`terraform init -migrate-state` copies the existing local state into the new backend and asks you to confirm.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Backend | Where state lives (`local` file, `kubernetes`, `s3`, ...) |
| Remote state | State kept somewhere shared, not on one disk |
| Lock | A marker that one run is writing; others must wait |
| Lease | Kubernetes object that records who holds something |
| `force-unlock` | A command that removes a stuck lock by hand |

### Do
1. **Create the `tfstate` namespace from a committed file.** The annotation tells Argo CD never to prune or delete it, in case you later hand this folder to Argo CD (in the `lab-infra` project, for example). Losing this namespace loses every state.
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
   You should see `namespace/tfstate created`.

2. **Add the backend and migrate.** Write `backend.tf` from the annotated version above, then:
   ```bash
   cd iac/learn/04-teams
   terraform init -migrate-state
   ```
   It asks something like `Do you want to copy existing state to the new backend?` Type `yes`. You should end with `Terraform has been successfully initialized!`. If you see `Error: ... namespaces "tfstate" not found`, step 1 didn't run; if you see `context "lab-k3s" does not exist`, list your contexts:
   ```bash
   kubectl config get-contexts
   ```

   Now look at both places:
   ```bash
   ls -l terraform.tfstate*
   kubectl --context lab-k3s -n tfstate get secret
   kubectl --context lab-k3s -n tfstate get secret tfstate-default-teams -o jsonpath='{.data.tfstate}' | base64 -d | gunzip | jq .serial
   terraform plan
   ```
   You should see a local `terraform.tfstate` that is now empty or nearly so (Terraform leaves the old file behind), the Secret `tfstate-default-teams` of type `Opaque`, the same serial as Day 1 or one higher, and `No changes.` from the plan. The middle command is the "read the library book by hand" route: base64-decode, unzip, then JSON. Once the plan is clean, delete the leftovers so nobody uses them by mistake:
   ```bash
   rm -f terraform.tfstate terraform.tfstate.backup
   ```

3. **Prove the lock works.** Open two terminals. In terminal 1:
   ```bash
   cd ~/k8s-lab/iac/learn/04-teams && terraform apply
   ```
   Leave it waiting at `Enter a value:`. It holds the lock while it waits. In terminal 2:
   ```bash
   kubectl --context lab-k3s -n tfstate get lease
   kubectl --context lab-k3s -n tfstate get lease lock-tfstate-default-teams -o yaml | grep -iE 'holderIdentity|lock'
   cd ~/k8s-lab/iac/learn/04-teams && terraform plan
   ```
   You should see the Lease, with a holder recorded, and the plan fails:
   ```text Expected output, roughly
   Error: Error acquiring the state lock

   Error message: ... lock-tfstate-default-teams ...
   Lock Info:
     ID:        3f1c9a2e-...
     Operation: OperationTypeApply
     Who:       you@rocky
   ```
   How to read it: `Who` and `Operation` tell you which person and command holds the book. Now ask to wait instead of failing:
   ```bash
   terraform plan -lock-timeout=3m
   ```
   While it waits, answer `no` in terminal 1. Terminal 2's plan should start within seconds.

4. **Back up the state.** It contains secrets, so it goes with your other recovery data from week 30, never into git:
   ```bash
   mkdir -p ~/dr-backup
   kubectl --context lab-k3s -n tfstate get secret -o yaml > ~/dr-backup/tfstate-$(date +%F).yaml
   ls -l ~/dr-backup/
   ```
   To restore one, you would apply that file into a fresh `tfstate` namespace (don't run this now):
   ```bash
   kubectl --context lab-k3s apply -f ~/dr-backup/tfstate-YYYY-MM-DD.yaml
   ```
   If that apply complains about `resourceVersion`, delete the `resourceVersion:` and `uid:` lines from a copy of the file and apply the copy.

5. **Break it: crash while holding the lock.** In terminal 1 start an apply and leave it at the prompt:
   ```bash
   cd ~/k8s-lab/iac/learn/04-teams && terraform apply
   ```
   In terminal 2 kill it hard, so it can't clean up, then plan:
   ```bash
   pkill -9 -x terraform
   terraform plan
   ```
   You should see the same `Error acquiring the state lock`, but this time nobody is really holding it. Copy the `ID:` value and release it:
   ```bash
   terraform force-unlock 3f1c9a2e-...      # use YOUR lock ID; type yes
   terraform plan                           # works again
   ```
   What this teaches: `force-unlock` is safe only when you are *sure* the holder is dead. If another apply were really running, you'd let two writers loose on one state, which is the exact thing the lock exists to prevent.

6. **Record and commit.** Add a line to the recovery section of `README.md`: where the state lives, how you back it up and where the backup file is kept. Then:
   ```bash
   cd ~/k8s-lab && git add README.md clusters iac notes && git status   # no .tfstate, no backup file
   git commit -m "feat: terraform state in kubernetes backend on lab-k3s"
   ```

:::details Optional: give Terraform its own identity
Right now Terraform uses your admin kubeconfig. A tighter setup is a ServiceAccount in `tfstate` with a Role allowing `get`, `list`, `create`, `update` and `delete` on `secrets` and on `leases` (API group `coordination.k8s.io`) in that namespace only, plus whatever the managed resources need elsewhere. For this lab the admin context is fine; write in your notes that you chose it.
:::

### Check yourself

:::details Why did this course pick the kubernetes backend over MinIO, and what does that choice cost?
It's built in and reuses the kubeconfig and RBAC you already have, with no extra service. The cost: anyone who can read Secrets in `tfstate` reads every state, state is only as available as lab-k3s, and backups are your job.
:::

:::details What Kubernetes object holds the lock, and what does it record while an apply runs?
A Lease named `lock-tfstate-<workspace>-<suffix>`. While held it records the lock ID and lock info: who holds it and which operation.
:::

:::details When is `force-unlock` safe, and when would it be dangerous?
Safe when the holder is certainly gone, such as a killed process or a crashed CI job. Dangerous when another run might still be working, because two writers would overwrite each other's state.
:::

:::details Why can't you write `namespace = var.state_ns` in the backend block?
The backend is set up before Terraform evaluates variables, so backend blocks accept only literal values.
:::

Extra reading (optional): the HashiCorp page "Backend Type: Kubernetes" lists every setting, such as `secret_suffix` and `labels`.

Docs: tfbackend tfk8sbe tfstatelock tfunlock leases

## Day 3: Refactor with moved, import and removed blocks
Goal: Rename resources, adopt objects created outside Terraform and stop managing others, all through reviewed plans rather than direct state edits.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### The problem: a rename looks like a demolition
Terraform matches code to real objects by **address**. Rename `kubernetes_config_map_v1.info` to `kubernetes_config_map_v1.team_info` and, as far as Terraform can tell, `info` was deleted from your code and a brand-new `team_info` appeared. So the plan says: destroy the three old ConfigMaps, create three new ones. For a ConfigMap that's a blip. For a database or a VM it's a disaster caused by tidying up a name.

You need a way to tell Terraform "same object, new name", and to do it in code so a reviewer sees it in the plan.

#### Changing the cloakroom ticket
Back to the cloakroom from Day 1. Three things you sometimes need to do to the ticket book:
- **Move** a ticket: "the coat on ticket 47 is now on ticket 52". The coat doesn't move. That's a `moved` block.
- **Adopt** a coat: someone hung a coat on the rail without a ticket; write one for it. That's an `import` block.
- **Release** a coat: tear up the ticket but leave the coat hanging, so it's no longer the cloakroom's problem. That's a `removed` block.

Where it breaks: a real cloakroom attendant would do these instantly. Terraform makes each one appear in a plan first, so you can check it before anything is written.

#### The three blocks, annotated

```hcl Refactor blocks, annotated
moved {
  from = kubernetes_config_map_v1.info        # the old address (no key = all for_each instances)
  to   = kubernetes_config_map_v1.team_info   # the new address
}

import {
  to = kubernetes_namespace_v1.legacy         # the address it should get in your code
  id = "legacy-app"                           # the real object's ID; the format depends on the resource
}

removed {
  from = kubernetes_namespace_v1.legacy       # forget this address...
  lifecycle {
    destroy = false                           # ...but leave the real object running
  }
}
```

The **ID format** for `import` is set by each resource type and listed at the bottom of its page in the provider docs. For the kubernetes provider, a namespace's ID is its name (`legacy-app`) and a namespaced object's ID is `namespace/name` (`legacy-app/app-config`).

Writing the resource block for an imported object by hand is tedious. `terraform plan -generate-config-out=generated.tf` writes a first draft for every import that has no resource block yet. The draft lists every attribute, so you trim it to what you mean to manage.

#### Why blocks beat the old commands
The older commands still exist: `terraform state mv`, `terraform state rm` and `terraform import`. They edit the state **immediately**, with no plan and no review. They're fine for a one-off repair on your own lab. For anything a teammate should see, use the blocks: they live in git, show up in the plan, and apply to every copy of the state that runs the code. Keep a `moved` block in the code until every copy of that state has applied it; for this single state that's after one apply.

Version note: `import` blocks need Terraform 1.5 or newer, `removed` blocks 1.7 or newer. OpenTofu has all three, but `lifecycle { destroy = false }` inside `removed` arrived later there than in Terraform: check your OpenTofu version's docs if it's rejected.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Refactor | Change the shape of code without changing what it builds |
| `moved` block | "Same object, new address" |
| `import` block | Adopt an existing object into state |
| `removed` block | Stop managing an object; optionally leave it running |
| Import ID | The string that identifies the real object, in the format the resource wants |

### Do
1. **See the demolition first.** In `main.tf`, rename the resource `kubernetes_config_map_v1.info` to `kubernetes_config_map_v1.team_info` (just the second label on the `resource` line). Then:
   ```bash
   cd ~/k8s-lab/iac/learn/04-teams
   terraform plan
   ```
   You should see `Plan: 3 to add, 0 to change, 3 to destroy.` with lines like `# kubernetes_config_map_v1.info["web"] will be destroyed`. Don't apply. Now add the fix:
   ```hcl iac/learn/04-teams/refactor.tf
   moved {
     from = kubernetes_config_map_v1.info
     to   = kubernetes_config_map_v1.team_info
   }
   ```
   ```bash
   terraform plan
   ```
   You should see, roughly:
   ```text Expected output, roughly
     # kubernetes_config_map_v1.info["web"] has moved to kubernetes_config_map_v1.team_info["web"]
     ...
   Plan: 0 to add, 0 to change, 0 to destroy.
   ```
   Apply it (type `yes`) and look at the new addresses:
   ```bash
   terraform apply
   terraform state list | grep config_map
   ```

2. **Make something behind Terraform's back, then adopt it.**
   ```bash
   kubectl --context lab-k3s create namespace legacy-app
   kubectl --context lab-k3s -n legacy-app create configmap app-config --from-literal=owner=ops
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
   ```
   You should see a warning that config was generated, and a new file. Open it:
   ```bash
   less generated.tf          # q to quit
   ```
   It has every attribute, many set to `null` or defaults. Trim it: keep `metadata { name, namespace }` and `data` for the ConfigMap, and `metadata { name }` for the namespace. Then:
   ```bash
   terraform plan          # expect: Plan: 2 to import, 0 to add, 0 to change, 0 to destroy.
   terraform apply
   ```
   If the plan shows `~ update in-place` as well, your trimmed block differs from the live object (often a label or annotation). Make them match, or accept the change knowingly.

3. **Break it: bad import IDs.** Add a temporary file:
   ```hcl iac/learn/04-teams/oops.tf
   import {
     to = kubernetes_config_map_v1.oops
     id = "app-config"
   }
   ```
   ```bash
   terraform plan -generate-config-out=oops-gen.tf
   ```
   You should see an error saying the ID isn't in the expected `namespace/name` form (exact wording varies by provider version). Change the ID to `"legacy-app/no-such-config"` and plan again: this time the error says the object can't be found. What it teaches: an import ID must name a real object in exactly the resource's format. Clean up:
   ```bash
   rm -f oops.tf oops-gen.tf
   ```

4. **Stop managing the legacy objects without deleting them.** Delete both resource blocks from `generated.tf` (or the whole file if nothing else is in it), delete `import.tf`, and add to `refactor.tf`:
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
   ```bash
   terraform plan
   ```
   You should see `# kubernetes_namespace_v1.legacy will no longer be managed by Terraform` for both, and `0 to destroy`. Apply, then check the object survived and tidy up by hand:
   ```bash
   kubectl --context lab-k3s get ns legacy-app          # still Active
   kubectl --context lab-k3s delete ns legacy-app
   ```
   Compare: if you had only deleted the resource blocks, the plan would have said `will be destroyed`.

5. **Try the old command once, so you recognise it.**
   ```bash
   terraform state mv 'kubernetes_config_map_v1.team_info["ml"]' 'kubernetes_config_map_v1.team_info["ml2"]'
   terraform plan
   ```
   `state mv` prints `Successfully moved 1 object(s).` with no prompt and no plan. The plan that follows wants to **destroy** `team_info["ml2"]` (the real ConfigMap in `team-ml`, since `ml2` isn't in your tfvars) and create `team_info["ml"]`. You just broke the map with one command. Move it back the same way, swapping the two addresses, and plan again:
   ```bash
   terraform state mv 'kubernetes_config_map_v1.team_info["ml2"]' 'kubernetes_config_map_v1.team_info["ml"]'
   terraform plan
   ```
   You should see `No changes.`

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add iac && git commit -m "refactor: moved, import and removed blocks"
   ```

### Check yourself

:::details What would have happened to the ConfigMaps if you'd renamed the resource without a moved block?
Terraform would destroy the three ConfigMaps and create three new ones, because the old address vanished from the code and a new one appeared.
:::

:::details Why prefer an `import` block over `terraform import`?
The block is in git and shows up in the plan, so it's reviewed before it changes state. The command writes to state immediately with no review.
:::

:::details What's the difference between deleting a resource block and adding a `removed` block with `destroy = false`?
Deleting the block makes the next plan destroy the real object. The `removed` block drops it from state and leaves it running.
:::

:::details What's the import ID of a ConfigMap `cfg` in namespace `shop`?
`shop/cfg`. A namespace on its own is just its name.
:::

Docs: tfmoved tfimport tfgenconfig tfremoved tfstatemv tfstaterm

## Day 4: Drift, lifecycle rules and sensitive values
Goal: Handle changes made outside Terraform on purpose, protect important objects with lifecycle rules, and understand what "sensitive" does and doesn't hide.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### Drift: the world changed behind the notebook
**Drift** is any difference between a real object and what Terraform's state says about it. Someone ran `kubectl label`, a controller added an annotation, a colleague "just fixed it quickly". Remember the plan steps from Day 1: refresh, then compare with your code. So a normal plan notices the drift and proposes to **put it back** to match the code. Terraform is like the Deployment from week 1: the file wins.

Sometimes that's right, and sometimes the change was a good one, or belongs to another tool. You need to *decide*, not let it happen by accident.

#### Two kinds of plan
```text Normal plan vs refresh-only
                     reads reality   compares with code   proposes to change objects
terraform plan            yes              yes                    yes (revert drift)
plan -refresh-only        yes              no                     no  (only shows drift)
```

`terraform apply -refresh-only` writes reality into the state without touching any object: "update the notebook, I've seen what changed". But your **code** still says the old thing, so the very next normal plan proposes the revert again. Refresh-only doesn't make the decision for you; it just records what happened. You then either change the code to match (keep the change) or apply normally (Terraform wins).

#### Lifecycle rules: standing instructions
A `lifecycle` block inside a resource gives Terraform standing orders about that resource. Think of notes on a hotel room door: "do not disturb", "don't move the towels".

```hcl A lifecycle block, annotated
resource "kubernetes_namespace_v1" "team" {
  # ...
  lifecycle {
    ignore_changes        = [metadata[0].annotations]  # someone else owns these; never revert them
    prevent_destroy       = true                       # any plan that would delete this is an error
    # create_before_destroy = true                     # when replacing, build the new one first
    # replace_triggered_by  = [some_resource.x]        # replace me whenever that changes
  }
}
```

- `ignore_changes` is for attributes another tool owns: annotations added by a controller, `replicas` owned by an autoscaler (HPA).
- `prevent_destroy` makes a plan **fail** if it would delete the resource, even `terraform destroy`. To really delete it you must first remove the line, which is a deliberate, reviewed change.
- `create_before_destroy` avoids a gap when something must be replaced.
- `replace_triggered_by` ties one resource's life to another's.

Lifecycle values must be literal: you can't write `prevent_destroy = var.protect`. You'll hit that tomorrow.

`metadata[0].annotations` reads "annotations inside the first (and only) `metadata` block". Blocks in the kubernetes provider are lists, so `[0]` picks the one there is.

#### Sensitive: a curtain, not a safe
`sensitive = true` on a variable or output tells Terraform not to **print** the value in plans and logs; you see `(sensitive value)` instead. It does **not** encrypt anything. The value is still stored in plain text in the state, which is why access to the `tfstate` namespace is the real security boundary. Newer Terraform (1.10 and later) adds **ephemeral** values and **write-only** arguments (1.11), which are never written to state at all. Only some resources offer write-only arguments; check the provider docs for the version you pin before relying on one.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Drift | The real object no longer matches what the state recorded |
| Refresh-only | A plan or apply that only updates state from reality |
| `lifecycle` | Standing instructions for one resource |
| `ignore_changes` | Don't revert these attributes |
| `prevent_destroy` | Fail any plan that would delete this |
| `sensitive` | Hide from output; still stored in state |
| Ephemeral / write-only | Values that are never saved in state |

### Do
1. **Make drift by hand and look at it two ways.**
   ```bash
   kubectl --context lab-k3s label ns team-web owner=alice
   kubectl --context lab-k3s annotate ns team-web note=manual
   cd ~/k8s-lab/iac/learn/04-teams
   terraform plan -refresh-only
   ```
   You should see a section like `Terraform detected the following changes made outside of Terraform since the last "terraform apply"`, showing `+ "owner" = "alice"` and `+ "note" = "manual"` on `kubernetes_namespace_v1.team["web"]`, and no actions. Now:
   ```bash
   terraform plan
   ```
   This time you should see `~ update in-place` with `- "owner" = "alice" -> null` (and the same for the annotation): Terraform wants to remove both. Don't apply.

2. **Decide per change.** You'll keep the label by putting it in code, and let annotations belong to whoever adds them. In the teams variable type, add an optional field: `owner = optional(string)`. In `terraform.tfvars`, give `web` an `owner = "alice"`. Then change the namespace resource:
   ```hcl iac/learn/04-teams/main.tf (namespace resource)
   resource "kubernetes_namespace_v1" "team" {
     for_each = var.teams
     metadata {
       name = "team-${each.key}"
       labels = merge(
         local.labels,
         { "lab.example/team" = each.key },
         each.value.owner == null ? {} : { owner = each.value.owner },  # add owner only if set
       )
     }
     lifecycle {
       ignore_changes  = [metadata[0].annotations]
       prevent_destroy = true
     }
   }
   ```
   ```bash
   terraform plan
   ```
   You should see `No changes.` The label is now wanted by the code, and the annotation is ignored. If the plan still wants to change something, read the `~` lines: usually a typo in the label key.

3. **Add a secret and find where it really lives.** Add `random = { source = "hashicorp/random", version = "~> 3.6" }` to `required_providers`, then write `secrets.tf` with a 24-character `random_password` per team, a `kubernetes_secret_v1` named `team-db` in each team namespace holding it, and a sensitive output `team_passwords`. Try first; the reference is below. Then:
   ```bash
   terraform init               # downloads the random provider
   terraform apply
   terraform output team_passwords
   terraform output -json team_passwords | jq .
   terraform state pull | jq '.resources[] | select(.type=="random_password") | .instances[0].attributes.result'
   ```
   You should see `<sensitive>` from the first output command, then the real passwords from `-json`, then a password straight out of the state. Ask who could read that state:
   ```bash
   kubectl --context lab-k3s auth can-i get secrets -n tfstate --as=system:serviceaccount:default:default
   ```
   `no` is the answer you want. The lesson: `sensitive` stopped the value appearing on screen by accident; it didn't stop anyone with access to the state.

4. **Break it: try to delete a protected namespace.** Remove `ml` from `terraform.tfvars` and plan:
   ```bash
   terraform plan
   ```
   You should see:
   ```text Expected output, roughly
   Error: Instance cannot be destroyed

     on main.tf line ..., in resource "kubernetes_namespace_v1" "team":
   Resource kubernetes_namespace_v1.team["ml"] has lifecycle.prevent_destroy set, but the plan
   calls for this resource to be destroyed. ...
   ```
   Put `ml` back. Then try a destroy, which fails with the same error before asking anything:
   ```bash
   terraform destroy
   ```
   What this teaches: `prevent_destroy` guards against a typo in a tfvars file wiping out a team.

5. **Commit.**
   ```bash
   cd ~/k8s-lab && git add iac && git commit -m "feat: lifecycle rules and sensitive values"
   ```

:::details Reference solution for the secret (write yours first)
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
    password = random_password.team[each.key].result   # the provider base64-encodes it for you
  }
}

output "team_passwords" {
  value     = { for k, p in random_password.team : k => p.result }
  sensitive = true
}
```
The password is readable with `terraform output -json`, in the state, and in the Secret itself. Whoever can read Secrets in `tfstate` can read every password Terraform ever generated.
:::

### Check yourself

:::details After `apply -refresh-only`, why does the next normal plan still want to change the namespace?
Refresh-only updated the state to match reality, but the code still describes the old values. A normal plan compares code with reality and proposes to revert.
:::

:::details Which lifecycle rule would you use for replicas that an HPA owns?
`ignore_changes = [...]` on the replicas attribute, so Terraform never resets what the autoscaler chose.
:::

:::details Where can a `sensitive = true` value still be read?
In the state, with `terraform output -json` or `-raw`, and in whatever object it was written to (here the Secret).
:::

:::details How do you really delete a resource that has `prevent_destroy = true`?
Remove the `prevent_destroy` line in a reviewed change, apply that, then make the change that destroys it.
:::

Docs: tfplan tflifecycle tfsensitive

## Day 5: Write a module
Goal: Turn the team namespace code into a reusable module with clear inputs and outputs, and move the existing objects into it with no downtime.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### The problem: the same three resources, everywhere
`04-teams` makes a namespace, a quota and a ConfigMap per team. Next week dev and prod both need that. Week 34's cluster will want namespaces too. Copying three resource blocks into every folder means fixing every bug in every copy. You want to write it once and *call* it.

#### A module is a function
If you've written any code: a module is a function. Inputs go in (variables), work happens inside (resources), results come out (outputs). If you haven't: a module is a **cake recipe**. The recipe says "needs: number of eggs, flavour". You (the caller) say "3 eggs, chocolate". Out comes a cake, and you can ask it "how many slices?" (an output). You can bake it ten times with different flavours and the recipe card never changes. Where it breaks: a recipe can't stop you burning the cake; a module also can't stop a bad input unless you add types and validation.

In Terraform terms, **any folder of `.tf` files is a module.** The folder you run `terraform` in is the **root module**. It calls **child modules** with `module` blocks.

```text Root module calls a child module
iac/learn/04-teams/          (root module: you run terraform here)
  main.tf  ── module "team" { source = "../../modules/app-namespace", name = ..., quota = ... }
                    │  inputs ↓                       ↑ outputs: module.team["web"].name
iac/modules/app-namespace/   (child module: never run directly)
  versions.tf   variables.tf   main.tf   outputs.tf   README.md
```

#### The standard layout
- `variables.tf`: the inputs, each with a `type`, a `description` and, if it's optional, a `default`.
- `main.tf`: the resources.
- `outputs.tf`: what callers may read.
- `versions.tf`: `required_providers` **only**, never a `provider "kubernetes" { ... }` block.
- `README.md`: what it does, inputs, outputs, an example.

Why no provider block inside? The provider is *where* things are built (which cluster, which credentials). That's the caller's decision. The caller configures the provider and Terraform hands it down to every child module automatically. A module with its own provider block also can't be used with `for_each`, which you'll see in the break-it step.

#### Designing the inputs

```hcl One input, annotated
variable "quota" {
  type = object({                         # a structured value with named fields
    cpu    = optional(string, "1")        # optional(type, default): caller may leave it out
    memory = optional(string, "1Gi")
    pods   = optional(number, 10)
  })
  default     = null                      # leaving the whole input out means "no quota"
  description = "Resource quota. Null means no quota."
}
```

For "maybe create this", use `count = condition ? 1 : 0`. With `count = var.quota == null ? 0 : 1` the quota exists zero or one times. Its address then ends in `[0]`, like `kubernetes_resource_quota_v1.this[0]`. Call the main resource in a module `this` when there's only one of its kind; it's a common convention.

#### Moving into a module changes every address
`kubernetes_namespace_v1.team["web"]` becomes `module.team["web"].kubernetes_namespace_v1.this`. You know from Day 3 what a changed address means without help: destroy and recreate. So you need `moved` blocks, one per instance. `moved` blocks can't loop with `for_each`, so three teams times three resources is nine blocks. That's the price of refactoring late, and the reason to design modules early.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Module | A folder of `.tf` files used as a reusable unit |
| Root module | The folder you run Terraform in |
| Child module | A module called by another with a `module` block |
| Input / output | A module's variables / the values it returns |
| `optional()` | An object field the caller may leave out, with a default |
| `source` | Where a `module` block finds the module's code |

### Do
1. **Write the module.** Create `iac/modules/app-namespace` with `versions.tf`, `variables.tf`, `main.tf` and `outputs.tf`. Inputs: `name`, `labels` (map of strings), `quota` (the optional object above), `config` (map of strings; empty means no ConfigMap) and `config_name` (default `app-config`). Outputs: `name` and `quota_enabled`. Try it yourself first; the reference is at the end of the day. Check it on its own:
   ```bash
   cd ~/k8s-lab/iac/modules/app-namespace
   terraform init -backend=false && terraform validate
   ```
   You should see `Success! The configuration is valid.` `-backend=false` because a child module has no state of its own. The module is never run here, so delete what `init` made:
   ```bash
   rm -rf .terraform .terraform.lock.hcl
   ```

2. **Call it from `04-teams`.** Replace the namespace, quota and ConfigMap resources in `main.tf` with one module call:
   ```hcl iac/learn/04-teams/main.tf
   module "team" {
     source   = "../../modules/app-namespace"   # a local path: relative to this folder
     for_each = var.teams                       # one copy of the module per team

     name        = "team-${each.key}"
     labels      = merge({ "lab.example/team" = each.key }, each.value.owner == null ? {} : { owner = each.value.owner })
     quota       = { cpu = each.value.cpu, memory = each.value.memory, pods = each.value.pods }
     config      = { team = each.key }
     config_name = "team-info"
   }
   ```
   In `secrets.tf`, change the Secret's namespace to `module.team[each.key].name`. In `refactor.tf`, delete the Day 3 `moved` and `removed` blocks: they've been applied to the only copy of this state.

3. **Add the moves, three per team.**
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
   # repeat these three for "data" and "ml"
   ```

4. **Install and plan until it's only moves.**
   ```bash
   cd ~/k8s-lab/iac/learn/04-teams
   terraform plan            # fails: Module not installed
   terraform init
   terraform plan
   ```
   The first plan fails with `Module not installed` and tells you to run `terraform init`: even a local module must be installed. After init you want nine `has moved to` lines and `Plan: 0 to add, 0 to change, 0 to destroy.` Read anything else carefully:
   - `will be destroyed` on an old address: a missing or misspelled `moved` block.
   - `~ update in-place` on labels: the module's labels don't produce exactly the same map as Day 4.

   Apply when it's clean, then look at the new `module.team[...]` addresses:
   ```bash
   terraform apply
   terraform state list
   ```

5. **Break it twice.**
   First, in the module's namespace add `prevent_destroy = var.protect` to its lifecycle block, add a `protect` variable, and validate from `04-teams`:
   ```bash
   cd ~/k8s-lab/iac/learn/04-teams && terraform init && terraform validate
   ```
   You should see an error that variables aren't allowed there: lifecycle settings must be literal. Remove it.

   Second, put a `provider "kubernetes" { config_path = "~/.kube/config" }` block inside the module and plan:
   ```bash
   terraform plan
   ```
   You should see roughly:
   ```text Expected output, roughly
   Error: Module is incompatible with count, for_each, and depends_on

   The module at module.team is a legacy module which contains its own local provider
   configurations, and so calling it may not use the count, for_each, or depends_on arguments.
   ```
   What it teaches: provider configuration belongs to the caller. Remove the block.

6. **Commit.**
   ```bash
   cd ~/k8s-lab && git add iac && git commit -m "feat: app-namespace module, teams moved into it"
   ```

:::details Stuck? Reference solution (write yours first)
```hcl iac/modules/app-namespace/versions.tf
terraform {
  required_version = ">= 1.6"
  required_providers {
    kubernetes = {
      source  = "hashicorp/kubernetes"
      version = ">= 3.0" # ">= 2.N" if you pinned 2.x on week 31, Day 4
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
Note that `prevent_destroy` from Day 4 is gone now, because a module can't switch it on per caller. That's a design trade-off worth a line in the module's README.
:::

### Check yourself

:::details Why doesn't a child module configure its own provider?
Where to build (which cluster, which credentials) is the caller's choice. The caller's provider is passed down automatically, and a module with its own provider block can't be used with `for_each`, `count` or `depends_on`.
:::

:::details How many `moved` blocks did this refactor need, and why can't one block cover all teams?
Nine: three resources for each of three teams. `moved` blocks can't use `for_each`, and a whole `for_each` resource can't be moved into a module that itself has `for_each`, so every instance needs its own block.
:::

:::details Why did the quota's new address end in `[0]`?
It uses `count = var.quota == null ? 0 : 1`, so it's a list of zero or one, and the one is at index 0.
:::

:::details What's in your module's interface, and what did you deliberately leave out?
Inputs `name`, `labels`, `quota`, `config`, `config_name`; outputs `name` and `quota_enabled`. Left out: provider configuration and lifecycle choices such as `prevent_destroy`, which can't vary per caller.
:::

Docs: tfmodules tfmoddev tfmodstruct tfmodprov tfmoved

## Day 6 (weekend): Module versions from git tags
Goal: Publish the module as a versioned git tag, consume it by ref, ship a new version, and upgrade one caller at a time. Allow about 3 hours.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (15 min)

#### The problem: "latest" changes under your feet
`source = "../../modules/app-namespace"` always means "whatever is in that folder right now". While you develop, that's handy. But next week dev and prod will both call this module. If you edit it for dev, prod's very next plan picks up the change too, before anyone decided prod should have it. You want each caller to say *which version* it uses, and move up only when it chooses.

#### Editions of a book
A git tag is a printed edition of a book. Edition 0.1.0 never changes once it's printed, even while the author keeps writing edition 0.2.0. A reader (caller) who owns 0.1.0 keeps reading 0.1.0 until they decide to buy 0.2.0. Where it breaks: technically a git tag *can* be moved or deleted. Treat yours as permanent; never re-tag a released version.

#### A git source, piece by piece

```text Reading a module source URL
git::ssh://git@github.com/USER/k8s-lab.git//iac/modules/app-namespace?ref=app-namespace-v0.1.0
│    │                                    │ │                          │
│    │                                    │ └ folder inside the repo   └ tag, branch or commit to check out
│    │                                    └ "//" separates the repo from the folder in it
│    └ how to reach the repo (SSH, using the key you push with)
└ "git::" forces Terraform to treat it as a git repo
```

The tag name includes the module name (`app-namespace-v0.1.0`) because one repo can hold several modules, each with its own versions. The number follows **semantic versioning**: `MAJOR.MINOR.PATCH`. Bump PATCH for a fix, MINOR for a new optional input (callers don't need to change anything), MAJOR for a change that breaks callers.

#### What `init` has to do with it
`terraform init` downloads every module into `.terraform/modules/`. A plan uses that downloaded copy. So when you change a `ref`, the downloaded copy no longer matches, and `plan` refuses until you run `terraform init` again. That's a feature: nothing new arrives without you asking for it.

```text Two callers, two versions
caller A (prod-like)  ── ref=app-namespace-v0.1.0 ──▶  no LimitRange
caller B (dev-like)   ── ref=app-namespace-v0.2.0 ──▶  LimitRange available
                                    both from the same repo, different tags
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Tag | A permanent name for one git commit, such as `app-namespace-v0.1.0` |
| `ref` | Which tag, branch or commit a git module source checks out |
| Semantic versioning | MAJOR.MINOR.PATCH: breaking, new feature, fix |
| Changelog | A list in the README of what changed in each version |
| `.terraform/modules` | Where `init` keeps downloaded module copies |

### Do
1. **Document, push and tag v0.1.0.** Add `iac/modules/app-namespace/README.md` with: one line of purpose, the inputs and outputs (a table is fine), a usage example (copy the module block from Day 5), and a `## Changelog` with `v0.1.0: first version`. Then:
   ```bash
   cd ~/k8s-lab && git add iac/modules && git commit -m "docs: app-namespace module readme"
   git push -u origin phase-08/week-32-state-modules
   git tag -a app-namespace-v0.1.0 -m "app-namespace module v0.1.0"
   git push origin app-namespace-v0.1.0
   git tag -l 'app-namespace-*'
   ```
   You should see `* [new tag] app-namespace-v0.1.0 -> app-namespace-v0.1.0` and the tag in the list. `-a` makes an annotated tag, which records who made it and when.

2. **Point `04-teams` at the tag.** Edit the `source` line in `main.tf` by hand to:
   ```hcl
   source   = "git::ssh://git@github.com/YOUR-USER/k8s-lab.git//iac/modules/app-namespace?ref=app-namespace-v0.1.0"
   ```
   If you don't remember your GitHub user name, this prints it:
   ```bash
   gh api user -q .login
   ```
   Then:
   ```bash
   cd ~/k8s-lab/iac/learn/04-teams
   terraform plan          # fails first
   terraform init
   terraform plan
   ls .terraform/modules/
   ```
   The first plan fails with roughly `Error: Module source has changed ... Run "terraform init"`. After init you should see `Downloading git::ssh://...` and then `No changes.` from the plan: the tag has the same code you already applied. If init fails with `Permission denied (publickey)`, test your key with the command below; Terraform uses the same SSH key as git.
   ```bash
   ssh -T git@github.com
   ```

3. **Make v0.2.0.** On the branch, add an optional `limits` input that creates a `kubernetes_limit_range_v1` with default container requests and limits when set (reference below). Add `v0.2.0: optional limits input` to the changelog. It's a MINOR bump because existing callers don't need to change. Then:
   ```bash
   cd ~/k8s-lab && git add iac/modules && git commit -m "feat(app-namespace): optional limits input"
   git push
   git tag -a app-namespace-v0.2.0 -m "app-namespace module v0.2.0" && git push origin app-namespace-v0.2.0
   ```

4. **Upgrade the caller on purpose.** In `04-teams/main.tf`, add `limits = each.key == "data" ? {} : null` to the module call (`{}` means "on, with all defaults") and change the ref to `app-namespace-v0.2.0`. Then:
   ```bash
   cd ~/k8s-lab/iac/learn/04-teams
   terraform init
   terraform plan          # expect: Plan: 1 to add, 0 to change, 0 to destroy.
   terraform apply
   kubectl --context lab-k3s describe limitrange -n team-data
   ```
   You should see one LimitRange added, `module.team["data"].kubernetes_limit_range_v1.this[0]`, and `describe` shows `Container  cpu  ...  50m  200m` style rows for default request and default limit.

5. **Break it: a version that doesn't exist.** Change the ref to `app-namespace-v0.3.0` and plan:
   ```bash
   terraform plan
   ```
   You get the "module source has changed" error again. Now run init:
   ```bash
   terraform init
   ```
   Now git itself fails, with something like `error downloading ... Remote branch app-namespace-v0.3.0 not found`. What it teaches: the error from `plan` means "you changed the source", the error from `init` means "that version doesn't exist". Put `v0.2.0` back and run `terraform init` again.

6. **Write up the week and merge.** In `notes/week-32.md`, write a short paragraph each on: what state is, why the kubernetes backend, the three refactor blocks, and module versioning. Then:
   ```bash
   cd ~/k8s-lab && git add . && git status     # no .tfstate, no .terraform/
   git commit -m "feat: app-namespace v0.2.0 consumed from a git tag"
   git push && gh pr create --fill --base main && gh pr checks --watch && gh pr merge --merge
   ```
   If `gh pr checks` reports no checks, merge on its own:
   ```bash
   gh pr merge --merge
   ```
   A merge commit (not squash) keeps the tagged commits on `main`, so the tags stay reachable from it.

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
`default` is the limit a container gets if it sets none; `default_request` is the request it gets if it sets none.
:::

### Check yourself

:::details Why did `plan` fail after you changed the `ref` until you ran `init`?
Plan uses the copy of the module that `init` downloaded into `.terraform/modules`. After the source changes, that copy is out of date, so Terraform refuses until `init` fetches the new one.
:::

:::details When would you point a caller at a local path, and when at a tag?
A local path while you're developing the module and its only caller in the same change. A tag for any caller that should stay on a known version while the module changes, such as prod.
:::

:::details Which callers get `v0.2.0` if a second configuration still pins `v0.1.0`?
Only the ones whose `ref` says `v0.2.0` and that have run `init`. The other stays on `v0.1.0` until someone changes its ref.
:::

:::details Why was adding `limits` a MINOR version bump and not MAJOR?
It's a new optional input with a default of `null`, so existing callers work unchanged.
:::

Docs: tfmodsrc tfmoddev tfinit gtag
