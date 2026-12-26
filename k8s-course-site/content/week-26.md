---
week: 26
phase: 6
title: VM operations
short: Operations
cluster: lab-k3s and lab-kubeadm
branch: phase-06/week-26-vm-operations
summary: Set CPU and memory sizing with instance types, and watch what happens to VMs when you drain a node. For live migration you need more than one node and shared ReadWriteMany storage, so build that on lab-kubeadm with nested virtualisation enabled. Finish by running a VM and a containerized app side by side and connecting them.
lede: You size VMs with instance types instead of hand-written CPU and memory, see what a drain does to a VM on a single node, then bring lab-kubeadm back with nested virtualisation and live-migrate a VM between workers while it serves traffic. You finish by connecting a containerized app to a database in a VM and passing the phase 6 gate.
links: kvit lm kvmaint kvsnap
---
This is the last week of the KubeVirt phase. You stop treating rocky1 as a pet you hand-tune, and start operating VMs the way a platform team does: sizes picked from a menu, nodes drained for maintenance, VMs moved between machines while they keep serving, and a VM working side by side with ordinary containers.

Days 1, 2, 5 and 6 run on lab-k3s. Days 3 and 4 run on lab-kubeadm, because live migration needs at least two nodes and shared ReadWriteMany storage, and lab-k3s has only one node. lab-kubeadm's workers are themselves KVM guests, so KubeVirt there needs **nested virtualisation**: a VM running inside a VM. You shut lab-kubeadm down in week 22; it comes back this week. Each day explains the idea before you touch anything, so the only thing you need from earlier weeks is the cluster state you built.

:::note
**Outside reading this week: none.** Every day is self-contained. The links at the bottom of each day are extras.
:::

### What you'll have by Sunday
- Instance types and a preference in `apps/vms/sizing/`, used by rocky1.
- KubeVirt and CDI on lab-kubeadm, and a VM that live-migrates between `worker1` and `worker2`.
- A Deployment on lab-k3s talking to PostgreSQL in rocky1 by Service name, and the tag `phase-06-complete`.

### This week's git habit
- Work on the branch `phase-06/week-26-vm-operations`, created on Day 1.
- Every day ends with a commit, for example `feat: instance types for vms`.
- lab-k3s files go under `apps/vms/`; lab-kubeadm files go under `clusters/lab-kubeadm/`. Never commit passwords or private keys.
- Day 6 ends with a push, a pull request, a merge to `main` and the tag `phase-06-complete`.

## Day 1: Instance types and preferences
Goal: Replace rocky1's hand-written CPU and memory with an instance type and a preference, and see how changes to them are handled.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The one thing that can differ on your cluster is the API version of the instance type objects; step 1 shows you how to ask the cluster which version it serves, so you don't need a website for that either.
:::

### Learn (25 min)

#### The problem: every VM is a hand-tuned snowflake
Right now rocky1's manifest says "2 cores, 2 GiB" in its own `domain.cpu` and `domain.memory`. That is fine for one VM. With twenty VMs, each with slightly different numbers typed by different people, nobody can answer "how big are our VMs?" or "make all the small ones bigger" without editing twenty files. Clouds solved this long ago: you don't type CPU and memory, you pick a size from a menu ("small", "medium", "large").

KubeVirt has the same idea, split into two objects.

#### The T-shirt and the tailor
- An **instance type** is a T-shirt size: S, M, L. It fixes the things that are about *capacity*, mainly how many vCPUs and how much memory. You pick a size; you don't alter it. If you want a different fit, you pick a different size.
- A **preference** is a tailor's note: "this person likes a looser collar". It sets *defaults* about how the guest is wired up, such as which disk bus or network card model to use. The VM can still override a preference.

So: the instance type says "how big", the preference says "how it's plugged together", and the VM says "which disks, which network, which cloud-init". Where the analogy breaks down: a real T-shirt that's been bought doesn't change when the shop changes its size chart. KubeVirt makes that true too, with a trick explained below.

#### Why the VM may not repeat what the size says
If a VM uses instance type `small` and *also* sets `domain.memory.guest: 3Gi`, which wins? KubeVirt's answer is "neither, the VM is wrong". The API rejects it. That sounds strict, but it is the point of a menu: if anyone can quietly override the size, you're back to snowflakes. Preferences are softer, because they're only defaults.

#### The snapshot: ControllerRevision
What happens when someone edits instance type `small` from 1 vCPU to 3 while ten VMs use it? If those VMs changed size on their next restart, a single edit could surprise every team. So, the first time a VM starts using an instance type, KubeVirt stores a **copy** of it in a `ControllerRevision` (a built-in Kubernetes object that just holds a frozen blob of data, the same kind Deployments and StatefulSets use to remember old versions). The VM then points at that copy, not at the live instance type.

```text How a VM keeps its size
VirtualMachine rocky1
  spec.instancetype: small ─────────┐  "I chose small"
                                    ▼
VirtualMachineInstancetype small  (live, editable: 1 vCPU, 2Gi)
                                    │ copied once, when rocky1 first used it
                                    ▼
ControllerRevision rocky1-small-...  (frozen: 1 vCPU, 2Gi)  ◀── rocky1 actually uses this
```

Later edits to `small` change the live object but not the frozen copy. To move a VM onto new values you change which instance type it points at (or clear the stored revision), and KubeVirt makes a new copy.

#### Namespaced and cluster-wide
Both objects come in two flavours, exactly like Role and ClusterRole:

| Object | Scope |
|---|---|
| `VirtualMachineInstancetype` | one namespace |
| `VirtualMachineClusterInstancetype` | whole cluster |
| `VirtualMachinePreference` | one namespace |
| `VirtualMachineClusterPreference` | whole cluster |

Recent KubeVirt releases can also install a ready-made set of cluster-wide sizes (the `u1` series, such as `u1.small` and `u1.medium`) and preferences named after operating systems. You'll check whether your cluster has them. You write your own namespaced ones today so you see every field.

#### The API version: ask the cluster
At the time of writing these objects live in the API group `instancetype.kubevirt.io` at version `v1beta1`. KubeVirt has been moving them towards a stable `v1`, so your release may serve `v1` as well, or instead. Don't guess. This prints the version your cluster serves, and that is the one to write:

```bash
kubectl api-resources --api-group=instancetype.kubevirt.io
```

#### The manifests, annotated
```yaml apps/vms/sizing/sizing.yaml, annotated (part)
apiVersion: instancetype.kubevirt.io/v1beta1   # use the version your cluster prints
kind: VirtualMachineInstancetype               # namespaced size
metadata:
  name: small
  namespace: vms                               # only VMs in vms can use it
spec:
  cpu:
    guest: 1          # vCPUs the guest sees
  memory:
    guest: 2Gi        # RAM the guest sees
---
apiVersion: instancetype.kubevirt.io/v1beta1
kind: VirtualMachinePreference                 # namespaced defaults
metadata:
  name: rocky
  namespace: vms
spec:
  devices:
    preferredDiskBus: virtio          # disks without an explicit bus get virtio
    preferredInterfaceModel: virtio   # NICs without an explicit model get virtio
```

And in the VM, the two references replace `domain.cpu` and `domain.memory`:

```yaml In rocky1's vm.yaml, annotated
spec:
  instancetype:
    kind: VirtualMachineInstancetype   # namespaced; ClusterInstancetype for cluster-wide
    name: small
  preference:
    kind: VirtualMachinePreference
    name: rocky
  template:
    spec:
      domain:
        # no cpu: and no memory: here any more, the instance type owns them
        devices: ...
```

#### Changing size on a running VM
If you switch rocky1 from `small` to `medium` while it runs, KubeVirt can't usually change the size of a running QEMU process, so it marks the VM with a **`RestartRequired`** condition: "your change is accepted and waiting; restart to apply it". Some recent releases can hot-plug extra CPU sockets or memory into a running VM when the cluster's rollout strategy is set to live updates; if your VM changes size without a restart, that's what happened. Either way, the condition and `nproc` in the guest tell you the truth.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Instance type | A named size (vCPU and memory) that a VM picks and may not override |
| Preference | Named defaults for how a guest is wired (disk bus, NIC model) that a VM may override |
| ControllerRevision | A frozen copy of data; here, the instance type as it was when the VM first used it |
| `RestartRequired` | A VM condition meaning "a change is waiting for a restart" |
| `u1` series | Ready-made cluster-wide sizes some KubeVirt releases install |

### Do
1. **Start the branch and see what exists.**
   ```bash
   kubectl config use-context lab-k3s
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-06/week-26-vm-operations
   kubectl api-resources --api-group=instancetype.kubevirt.io
   kubectl get virtualmachineclusterinstancetypes 2>/dev/null | head
   kubectl get virtualmachineclusterpreferences 2>/dev/null | head
   ```
   You should see something like:
   ```text Expected output, roughly
   NAME                                SHORTNAMES          APIVERSION                          NAMESPACED   KIND
   virtualmachineclusterinstancetypes  vmclusterinstancetype,...  instancetype.kubevirt.io/v1beta1  false   VirtualMachineClusterInstancetype
   virtualmachineclusterpreferences    vmcps,...           instancetype.kubevirt.io/v1beta1    false        VirtualMachineClusterPreference
   virtualmachineinstancetypes         vminstancetype,...  instancetype.kubevirt.io/v1beta1    true         VirtualMachineInstancetype
   virtualmachinepreferences           vmpref,...          instancetype.kubevirt.io/v1beta1    true         VirtualMachinePreference

   NAME          AGE
   cx1.2xlarge   30d
   ...
   u1.medium     30d
   u1.small      30d
   ```
   How to read it: the `APIVERSION` column is the version you write in your files. If it shows `v1` as well, either works; note which you used in `notes/week-26.md`. If the two `get` commands print nothing, your release doesn't install the common sizes; that is fine, you're writing your own.

2. **Write `apps/vms/sizing/sizing.yaml`** with two namespaced instance types in `vms`, `small` (1 vCPU, 2Gi) and `medium` (2 vCPU, 4Gi), and the preference `rocky`, using the annotated example. Add a `kustomization.yaml` in `apps/vms/sizing/` listing `sizing.yaml`, and add `sizing` to the `resources` of `apps/vms/kustomization.yaml` from last weekend. Check it renders:
   ```bash
   kubectl kustomize apps/vms/sizing
   ```
   You should see your three objects printed back. A `no matches for kind` error at apply time means the API version is wrong: use the one from step 1.

3. **Move rocky1 onto them.** In `apps/vms/rocky1/vm.yaml`, add `instancetype` and `preference` (annotated above) and delete `domain.cpu` and `domain.memory`. Apply, restart and check:
   ```bash
   kubectl apply -k apps/vms/sizing && kubectl apply -f apps/vms/rocky1/vm.yaml
   virtctl -n vms restart rocky1
   kubectl -n vms wait vmi rocky1 --for condition=Ready --timeout=5m
   kubectl -n vms get vm rocky1 -o jsonpath='{.spec.instancetype}{"\n"}{.status.instancetypeRef}{"\n"}'
   kubectl -n vms get controllerrevisions
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'nproc; free -m'
   ```
   You should see something like:
   ```text Expected output, roughly
   {"kind":"VirtualMachineInstancetype","name":"small"}
   {"controllerRevisionRef":{"name":"rocky1-small-v1beta1-3f9c...-1"},"kind":"VirtualMachineInstancetype","name":"small"}
   NAME                                   CONTROLLER                      REVISION   AGE
   rocky1-rocky-v1beta1-8a1d...-1         virtualmachine.kubevirt.io/rocky1   0      30s
   rocky1-small-v1beta1-3f9c...-1         virtualmachine.kubevirt.io/rocky1   0      30s
   1
                  total        used        free      shared  buff/cache   available
   Mem:            1771         240        1350           8         180        1531
   ```
   How to read it: the first line is what you asked for; the second is where KubeVirt recorded the frozen copy. Older releases put the revision name in `spec.instancetype.revisionName` instead, so if the second line is empty, look there. Two ControllerRevisions exist, one for the size and one for the preference. `nproc` shows 1, and `free -m` a little under 2048 MiB, because the kernel keeps some memory for itself.

   If the apply is rejected with a message about `domain.cpu` or `domain.memory` conflicting with the instance type, you missed one of the lines to delete.

4. **Resize.** Change `name: small` to `name: medium` in the VM, apply, and look at the conditions before restarting:
   ```bash
   kubectl apply -f apps/vms/rocky1/vm.yaml
   kubectl -n vms get vm rocky1 -o jsonpath='{range .status.conditions[*]}{.type}={.status} {end}{"\n"}'
   virtctl -n vms restart rocky1 && kubectl -n vms wait vmi rocky1 --for condition=Ready --timeout=5m
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'nproc'
   ```
   You should see `RestartRequired=True` among the conditions, then `2` from `nproc` after the restart. If there's no `RestartRequired` and `nproc` already says 2 before restarting, your cluster hot-plugged the change (see Learn); write that down. Decide which size you want rocky1 to keep for the gate and leave the file that way.

5. **Break it on purpose, twice.**
   First, put `memory: {guest: 3Gi}` back under `domain` in rocky1's VM spec, alongside the instance type, and apply:
   ```bash
   kubectl apply -f apps/vms/rocky1/vm.yaml
   ```
   You should get an error from KubeVirt's admission webhook, something like `admission webhook "virtualmachine-validator.kubevirt.io" denied the request: VM field(s) spec.template.spec.domain.memory.guest conflicts with selected instance type`. That's the "no altering the T-shirt" rule. Remove the lines again.

   Second, edit the live instance type your VM uses to 3 vCPU and see whether the VM notices (the command patches `medium`; if you kept rocky1 on `small`, patch `small` and expect `1` below):
   ```bash
   kubectl -n vms patch virtualmachineinstancetype medium --type=merge -p '{"spec":{"cpu":{"guest":3}}}'
   virtctl -n vms restart rocky1 && kubectl -n vms wait vmi rocky1 --for condition=Ready --timeout=5m
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'nproc'
   ```
   You should still see `2`. The VM runs from its frozen ControllerRevision, not from the live object. (Some newer releases may refuse edits to an instance type's spec entirely; if the patch is rejected, that's the same protection from the other side.) Put the instance type back with `kubectl apply -k apps/vms/sizing`, so the cluster matches git.

6. **Commit.**
   ```bash
   git add apps/vms notes && git commit -m "feat: instance types and preference for vms"
   ```
   Add a line to `notes/mistakes.md` if the revision behaviour surprised you.

:::details Stuck? Reference solution (write yours first)
```yaml apps/vms/sizing/sizing.yaml
apiVersion: instancetype.kubevirt.io/v1beta1
kind: VirtualMachineInstancetype
metadata:
  name: small
  namespace: vms
spec:
  cpu:
    guest: 1
  memory:
    guest: 2Gi
---
apiVersion: instancetype.kubevirt.io/v1beta1
kind: VirtualMachineInstancetype
metadata:
  name: medium
  namespace: vms
spec:
  cpu:
    guest: 2
  memory:
    guest: 4Gi
---
apiVersion: instancetype.kubevirt.io/v1beta1
kind: VirtualMachinePreference
metadata:
  name: rocky
  namespace: vms
spec:
  devices:
    preferredDiskBus: virtio
    preferredInterfaceModel: virtio
```
```yaml apps/vms/sizing/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - sizing.yaml
```
```yaml In rocky1's vm.yaml
spec:
  instancetype:
    kind: VirtualMachineInstancetype
    name: small
  preference:
    kind: VirtualMachinePreference
    name: rocky
```
:::

### Check yourself

:::details What's the difference between an instance type and a preference?
An instance type sets capacity (vCPU, memory) and can't be overridden by the VM. A preference sets defaults for how the guest is wired up (disk bus, NIC model and similar), and the VM may override them.
:::

:::details Why is a VM that sets its own memory alongside an instance type rejected?
Because the instance type owns that field. Allowing overrides would let every VM drift from the menu of sizes, which is exactly what instance types exist to stop. KubeVirt's admission webhook refuses the conflict.
:::

:::details What protects running VMs from edits to the instance type they use?
The ControllerRevision: a frozen copy of the instance type taken when the VM first used it. The VM keeps using that copy until you point it at a different instance type.
:::

:::details How do you find out which API version to write for instance types?
Run this and read the `APIVERSION` column:

```bash
kubectl api-resources --api-group=instancetype.kubevirt.io
```
:::

Docs: kvit kvlife

## Day 2: Draining a node with VMs on it
Goal: See what each eviction strategy does to a VM when its node is drained, on a single-node cluster where there's nowhere to go.

:::note
**Outside reading needed today: none.** Everything you need is on this page, including a recap of drains and PodDisruptionBudgets from the CKA weeks.
:::

### Learn (20 min)

#### The problem: nodes need maintenance, VMs hate being switched off
Every node eventually needs a kernel update, a reboot or a hardware fix. For pods that is routine: you **drain** the node, the pods are recreated somewhere else, and nobody notices because a Deployment has spare copies. A VM is different. There's usually exactly one copy, it has state in memory (open connections, caches, a half-written file), and "recreate it elsewhere" means a reboot of the guest. So KubeVirt needs a say in what a drain does to a VM.

#### Recap: what a drain does
`kubectl drain NODE` does two things:
1. **Cordon**: mark the node unschedulable, so nothing new lands there.
2. **Evict** each pod on it through the **eviction API**. An eviction is a polite delete: it asks "may I remove this pod?" and the API server checks any **PodDisruptionBudget** (PDB) that covers the pod. If removing it would break the budget, the answer is "not now" and drain retries every few seconds, forever or until `--timeout`.

A running VM is a `virt-launcher` pod, so a drain evicts it like any other pod. Evicting the launcher pod kills QEMU, which is like pulling the VM's power cable. Unless KubeVirt steps in.

#### The removal company
Think of the node as a house being renovated and the VM as a tenant.
- `None`: the builders just switch the power off. The tenant is turned out. If the VM's `runStrategy` is `Always`, KubeVirt immediately tries to start it again, but the only house is closed for building work (cordoned), so it waits outside until you uncordon.
- `LiveMigrate`: the tenant must be moved by a removal company, with the furniture still in use (live migration, Day 4). KubeVirt **refuses** the eviction and starts a migration instead. If there's no other house, the move can never happen, and the builders wait forever.
- `LiveMigrateIfPossible`: use the removal company if the tenant *can* be moved; if not, switch the power off.
- `External`: refuse the eviction and leave it to some other tool (for example a cluster upgrade operator) to deal with.

Where the analogy breaks: a real removal company checks there's a destination before starting. KubeVirt's `LiveMigratable` condition (below) only checks the VM *could* be moved, not that there's anywhere to move it to.

#### How KubeVirt blocks the eviction
For a VM with `LiveMigrate`, KubeVirt does two things:
- It creates a **PDB** covering the launcher pod with "at least one must stay", named something like `kubevirt-disruption-budget-xxxxx`. That makes plain evictions fail.
- Its API server registers a check on evictions of launcher pods. When one arrives, it marks the VMI for evacuation and starts a migration. The drain sees a refusal and retries; once the migration has moved the VM, the old launcher pod finishes and the drain can complete.

On lab-k3s there's one node, so the migration has no target and stays pending. The drain retries until its timeout. That is today's main lesson.

#### Two conditions to read
The conditions of the running VM (you will print them in step 1) include a `LiveMigratable` condition. It is `True` when nothing in the VM itself prevents migration (for example all disks are ReadWriteMany, which rocky1's `nfs-csi` disks are). It is about the VM, not the cluster, so on a single node it can say `True` even though a migration can never succeed.

#### Where the strategy is set
- Per VM: `spec.template.spec.evictionStrategy` in the VirtualMachine.
- Cluster default: `spec.configuration.evictionStrategy` in the `KubeVirt` resource in namespace `kubevirt`. Empty means "not set"; what KubeVirt then does by default has changed between releases (older ones treated unset as `None`), so set it explicitly on the VM and you never have to remember.

```yaml In rocky1's vm.yaml, annotated
spec:
  runStrategy: Always            # if the VM stops, start it again
  template:
    spec:
      evictionStrategy: None     # what a drain may do: None | LiveMigrate | LiveMigrateIfPossible | External
```

#### Draining only VMs
`kubectl drain` evicts every pod. KubeVirt's maintenance docs show a handy variant: `--pod-selector=kubevirt.io=virt-launcher` evicts only launcher pods, so you can see what happens to the VMs without disturbing everything else. The node is still cordoned either way.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Drain | Cordon a node, then evict every pod on it |
| Cordon | Mark a node unschedulable; existing pods stay |
| Eviction API | The polite delete that respects PodDisruptionBudgets |
| PodDisruptionBudget (PDB) | A rule like "at least 1 of these pods must stay up" |
| `evictionStrategy` | What KubeVirt does when a VM's launcher pod is evicted |
| `LiveMigratable` | VMI condition: nothing in the VM itself prevents migration |

### Do
1. **Look at rocky1's strategy, the cluster default and its conditions.**
   ```bash
   kubectl config use-context lab-k3s
   kubectl -n vms get vm rocky1 -o jsonpath='{.spec.template.spec.evictionStrategy}{"\n"}'
   kubectl -n kubevirt get kubevirt kubevirt -o jsonpath='{.spec.configuration.evictionStrategy}{"\n"}'
   kubectl -n vms get vmi rocky1 -o jsonpath='{range .status.conditions[*]}{.type}={.status} {end}{"\n"}'
   ```
   You should see two lines that are probably empty (nothing set), then something like:
   ```text Expected output, roughly
   Ready=True LiveMigratable=True AgentConnected=True ...
   ```
   How to read it: `LiveMigratable=True` because rocky1's disks are ReadWriteMany NFS and it uses masquerade networking. Write in `notes/week-26.md` why that does **not** mean it can actually move on lab-k3s (one node). If it's `False`, read the reason and note it:
   ```bash
   kubectl -n vms get vmi rocky1 -o jsonpath='{.status.conditions[?(@.type=="LiveMigratable")].message}'
   ```

2. **`None`: the power-off.** Set `evictionStrategy: None` in `apps/vms/rocky1/vm.yaml` (annotated above), apply, then drain only VM pods:
   ```bash
   kubectl apply -f apps/vms/rocky1/vm.yaml
   NODE=$(kubectl get nodes -o name | head -1)
   kubectl drain $NODE --pod-selector=kubevirt.io=virt-launcher --ignore-daemonsets --delete-emptydir-data --timeout=120s
   kubectl -n vms get vm,vmi,pods
   ```
   You should see the drain report `evicting pod vms/virt-launcher-rocky1-xxxxx`, `pod/virt-launcher-rocky1-xxxxx evicted` and `node/... drained`, then something like:
   ```text Expected output, roughly
   NAME                                AGE   STATUS       READY
   virtualmachine.kubevirt.io/rocky1   20d   ErrorUnschedulable   False

   NAME                                        AGE   PHASE        IP    NODENAME   READY
   virtualmachineinstance.kubevirt.io/rocky1   10s   Scheduling                    False

   NAME                             READY   STATUS    RESTARTS   AGE
   virt-launcher-rocky1-7hq2m       0/2     Pending   0          10s
   ```
   How to read it: the old VM was switched off; `runStrategy: Always` made KubeVirt create a new VMI at once, but its launcher pod is `Pending` because the only node is cordoned. Describing the pod shows an event like `0/1 nodes are available: 1 node(s) were unschedulable` (use your own pod name from the listing):
   ```bash
   kubectl -n vms describe pod virt-launcher-rocky1-7hq2m
   ```
   Now let it back:
   ```bash
   kubectl uncordon $NODE
   kubectl -n vms wait vmi rocky1 --for condition=Ready --timeout=5m
   ```
   The VM boots from scratch. Anything that was only in its memory is gone.

3. **`LiveMigrate`: the refusal.** Change the strategy to `LiveMigrate`, apply, and drain again in one terminal:
   ```bash
   kubectl apply -f apps/vms/rocky1/vm.yaml
   kubectl drain $NODE --pod-selector=kubevirt.io=virt-launcher --ignore-daemonsets --delete-emptydir-data --timeout=120s
   ```
   In a second terminal, look at what KubeVirt did:
   ```bash
   kubectl -n vms get pdb
   kubectl -n vms get vmim
   kubectl -n vms get events --sort-by=.lastTimestamp | tail -8
   ```
   You should see the drain repeat lines like `error when evicting pods/"virt-launcher-rocky1-xxxxx" -n "vms" (will retry after 5s): ...` (the text after the colon is either a PDB message, `Cannot evict pod as it would violate the pod's disruption budget`, or KubeVirt's own `Eviction triggered evacuation of VMI`). The PDB list shows a `kubevirt-disruption-budget-...` with `MIN AVAILABLE 1`. A migration object (VMIM) may appear stuck in `Pending` or `Scheduling`, because there's no other node. After 120 seconds the drain gives up with a timeout error. The VM never stopped. Clean up:
   ```bash
   kubectl uncordon $NODE
   kubectl -n vms delete vmim --all
   ```

4. **`LiveMigrateIfPossible`.** Set it, apply, drain the same way, and watch. Because rocky1 is `LiveMigratable=True`, KubeVirt treats it like `LiveMigrate` and the drain hangs the same way. It would only fall back to a power-off for a VM that can't migrate at all (for example one with a ReadWriteOnce disk). Uncordon and delete any VMIM afterwards. Write that difference in your notes.

5. **Write the table and choose.** In `notes/week-26.md`, write a table: strategy, what the drain did, what happened to the VM, and when you'd use each. Then set rocky1 back to `evictionStrategy: None` (on a one-node cluster, that is the honest choice: there's nowhere to migrate to), apply, and commit:
   ```bash
   kubectl apply -f apps/vms/rocky1/vm.yaml
   git add apps/vms notes && git commit -m "feat: explicit eviction strategy for rocky1"
   ```

6. **Break it on purpose, safely: a full drain.** With `LiveMigrate` set again (apply it), run a normal drain without the pod selector, as a node upgrade would:
   ```bash
   kubectl drain $NODE --ignore-daemonsets --delete-emptydir-data --timeout=180s
   ```
   You should see many pods evicted (Traefik, CoreDNS, your apps) and then the drain stuck retrying on the launcher pod until it times out. Meanwhile your other apps are down: they were evicted and can't be rescheduled on the cordoned node. Recover at once:
   ```bash
   kubectl uncordon $NODE
   kubectl get pods -A | grep -v Running
   ```
   After a minute everything should be `Running` again. What it teaches: on a single node, a `LiveMigrate` VM makes "drain the node for an upgrade" impossible, and drain has already taken everything else down by the time it gets stuck. Put rocky1 back to `None` and apply.

**Break/fix.** Step 6 above: drain a single-node cluster with a LiveMigrate VM.

:::details Break/fix answer (try it first)
The drain hangs, because KubeVirt refuses to let the launcher pod be evicted until the VM has migrated, and with only one node there's nowhere to migrate to. Everything else on the node has already been evicted. `kubectl uncordon` recovers; the long-term fix is either a second node with shared storage (Day 4) or `evictionStrategy: None` on a single node.
:::

### Check yourself

:::details Why does a `LiveMigrate` VM block a drain on a single-node cluster?
KubeVirt refuses the eviction and tries to migrate the VM instead. The migration needs another node to run the target launcher pod, and there isn't one, so it never completes and the eviction is refused again and again.
:::

:::details What does KubeVirt create to block the eviction?
A PodDisruptionBudget covering the VM's launcher pod (minimum available 1), plus its own check on launcher pod evictions that triggers a migration.
:::

:::details Which strategy would you choose for a cluster where some VMs can migrate and some can't?
`LiveMigrateIfPossible`: VMs that can migrate move, and the ones that can't are shut down so the drain can finish, instead of blocking it.
:::

:::details Why did rocky1 show `LiveMigratable=True` on a one-node cluster?
The condition only checks the VM itself (shared disks, supported network). It doesn't check whether another node exists.
:::

Docs: kvmaint drain pdb

## Day 3: Prepare lab-kubeadm for live migration
Goal: Bring lab-kubeadm back, confirm nested virtualisation works on the workers, and install KubeVirt and CDI there from the pinned manifests.

:::note
**Outside reading needed today: none.** The commands for enabling nested virtualisation on the host are on this page (and in the baseline page of this course). Everything else reuses files you already have in your repo.
:::

### Learn (25 min)

#### The problem: lab-k3s has nowhere to move a VM to
Yesterday's drain hung because a VM can only be moved if there's a second machine to move it to, and both machines can reach its disk. lab-k3s is one node. lab-kubeadm has two workers, `worker1` (`192.168.122.21`) and `worker2` (`192.168.122.22`), and shared NFS storage from week 11. So that's where live migration happens. But it comes with a twist.

#### Nested virtualisation: a dream inside a dream
lab-kubeadm's workers are not real machines. They are KVM virtual machines on your Rocky host (week 8). KubeVirt on those workers wants to start KVM virtual machines of its own. So you get three layers:

```text Three layers
Rocky host (real CPU, KVM)                         layer 0
  └─ worker1 (a KVM guest, runs Kubernetes)        layer 1
       └─ virt-launcher pod → QEMU → mig1 (a VM)   layer 2
```

For layer 2 to use hardware acceleration, two things must be true:
1. **The host's KVM module must allow nesting.** KVM has a switch called `nested`. If it's off, guests are never shown the CPU's virtualisation feature.
2. **The guest must see the CPU's virtualisation flag** (`vmx` on Intel, `svm` on AMD). Week 8 started the workers with `--cpu host-passthrough`, which shows the guest your real CPU, flags included.

If both are true, each worker has its own `/dev/kvm` and KubeVirt there works exactly like on lab-k3s, only a little slower. If not, there's no `/dev/kvm` in the worker, KubeVirt reports the node can't run VMs, and VMs sit in `Scheduling` forever.

Where the dream analogy breaks down: the inner VM isn't slower in every way. CPU-heavy work runs at close to full speed with hardware help; it's mainly disk and network that pay for the extra layer.

#### Why live migration needs shared ReadWriteMany storage
Live migration copies a running VM to another node while it keeps running:
1. A **target** launcher pod starts on the other node.
2. The source copies the VM's memory to the target, page by page, while the VM keeps running. Pages the VM changes during the copy are sent again.
3. When only a little is left, the VM is paused for a moment, the last pages and the CPU state are copied, and the target resumes it. The source launcher pod then finishes.

Notice what isn't copied: **the disks**. Copying 12 GiB of disk while it's being written would take far too long. Instead, the target opens the *same* disk. For a moment both launcher pods, on two different nodes, have the disk mounted. A ReadWriteOnce volume can only be mounted on one node, so the second mount fails. A **ReadWriteMany** (RWX) volume can be mounted by many nodes at once. That's why every disk of a migratable VM must be RWX. On lab-kubeadm, the default StorageClass `nfs-csi` (week 11, served from `/srv/nfs/kubeadm` on `192.168.122.1`) gives you that.

Think of moving house while still living in it: you can carry the furniture (memory) across one piece at a time, but the garden (disk) can't be carried, so both houses must share the same garden.

#### A side note on growing NFS disks
Your `nfs-csi` class says `allowVolumeExpansion: true` (week 11). Whether growing a PVC actually works depends on the version of the NFS CSI driver: some releases accept the resize, others leave the PVC with a resize error event. Even when it "works", NFS has no per-folder size limit, so the number is a label, not a fence: a volume can fill the whole export. Keep that in mind when you size VM disks on NFS. Step 4 has you check what your class says; you don't need to resize anything this week.

#### Keep the mesh out of the way
lab-kubeadm runs Istio in ambient mode (weeks 16 to 21). A namespace joins the mesh only when it carries the label `istio.io/dataplane-mode=ambient`. Don't add it to `vms` this week. You want to test one new thing at a time: KubeVirt, not KubeVirt plus the mesh.

#### Same KubeVirt on both clusters
You pinned KubeVirt and CDI in git in weeks 22 and 24 (`clusters/lab-k3s/kubevirt/` and `clusters/lab-k3s/cdi/`). Reuse the same files, so both clusters run the same version and you have one thing to upgrade. Your `install.sh` acts on whatever kubectl context is current, so switching context first is enough.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Nested virtualisation | Running a VM inside a VM with hardware acceleration |
| `vmx` / `svm` | The CPU flag for Intel / AMD hardware virtualisation |
| `host-passthrough` | Show the guest the host's real CPU model and flags |
| Live migration | Moving a running VM's memory to another node while it runs |
| ReadWriteMany (RWX) | A volume many nodes can mount at once |
| `devices.kubevirt.io/kvm` | The node resource virt-handler advertises when `/dev/kvm` works |

### Do
1. **On the host, check nesting and start lab-kubeadm.**
   ```bash
   cat /sys/module/kvm_intel/parameters/nested 2>/dev/null || cat /sys/module/kvm_amd/parameters/nested
   for vm in lb1 cp1 cp2 cp3 worker1 worker2; do sudo virsh start $vm 2>/dev/null; done
   sudo virsh list
   ```
   You should see `Y` (or `1`), then the six VMs `running`. If you see `N` or `0`, nesting is off. Turn it on (Intel shown; use `kvm_amd` on AMD):
   ```bash
   echo 'options kvm_intel nested=1' | sudo tee /etc/modprobe.d/kvm-nested.conf
   ```
   Stop rocky1 on lab-k3s too, so nothing is using `/dev/kvm`, then shut down the lab-kubeadm VMs and reload the module (on AMD, `kvm_amd` in the last two lines):
   ```bash
   virtctl --context lab-k3s -n vms stop rocky1
   for vm in worker2 worker1 cp3 cp2 cp1 lb1; do sudo virsh shutdown $vm; done
   sudo modprobe -r kvm_intel && sudo modprobe kvm_intel
   cat /sys/module/kvm_intel/parameters/nested
   ```
   If `modprobe -r` says the module is in use, reboot the host instead. Then start everything again. The workers need a **cold start** (shut down, then start), not a reboot from inside, to see the new CPU flags:
   ```bash
   for vm in lb1 cp1 cp2 cp3 worker1 worker2; do sudo virsh start $vm; done
   virtctl --context lab-k3s -n vms start rocky1
   ```

   Wait a minute or two, then check the cluster:
   ```bash
   kubectl config use-context lab-kubeadm
   kubectl get nodes -o wide
   ```
   You should see `cp1`, `cp2`, `cp3`, `worker1` and `worker2` all `Ready`. If some say `NotReady`, give them another minute; after weeks switched off, the kubelets need to renew their connection. If a node stays `NotReady`, `ssh` to it and read the kubelet log; an expired certificate shows up there (week 10 covered renewal):
   ```bash
   sudo journalctl -u kubelet -n 30
   ```

2. **On each worker, check KVM is available inside the guest.**
   ```bash
   for w in worker1 worker2; do echo "== $w"; ssh lab@$w 'grep -Ec "(vmx|svm)" /proc/cpuinfo; ls -l /dev/kvm'; done
   ```
   You should see a number above zero (one per vCPU) and a line like `crw-rw-rw-. 1 root kvm 10, 232 ... /dev/kvm` for each worker. `0` and `No such file or directory` mean nesting isn't reaching the guest: go back to step 1, and check the worker's CPU mode on the host (it should say `host-passthrough`):
   ```bash
   sudo virsh dumpxml worker1 | grep -i 'cpu mode'
   ```

   For a fuller check, `virt-host-validate` (from the libvirt client tools) is handy:
   ```bash
   ssh lab@worker1 'sudo dnf install -y -q libvirt-client && sudo virt-host-validate qemu | grep -E "hardware|/dev/kvm"'
   ```
   You should see `PASS` on both lines. If `virt-host-validate` isn't found, ask dnf which package has it on your Rocky release:
   ```bash
   ssh lab@worker1 dnf provides '*/virt-host-validate'
   ```

3. **Install KubeVirt and CDI from the pinned files.**
   ```bash
   cd ~/k8s-lab
   mkdir -p clusters/lab-kubeadm/kubevirt
   cp clusters/lab-k3s/kubevirt/{kubevirt-operator.yaml,kubevirt-cr.yaml,VERSION,install.sh,uninstall.sh} clusters/lab-kubeadm/kubevirt/
   kubectl config current-context        # must say lab-kubeadm
   clusters/lab-kubeadm/kubevirt/install.sh
   kubectl apply --server-side -f clusters/lab-k3s/cdi/cdi-operator.yaml
   kubectl -n cdi rollout status deploy/cdi-operator
   kubectl apply --server-side -f clusters/lab-k3s/cdi/cdi-cr.yaml
   kubectl wait cdi cdi --for condition=Available --timeout=10m
   kubectl -n kubevirt get pods -o wide
   ```
   You should see `Installing KubeVirt v1.10.0` (your pinned version), and after a few minutes `condition met` twice. The pod list looks roughly like:
   ```text Expected output, roughly
   NAME                              READY   STATUS    NODE
   virt-api-6d8f...                  1/1     Running   worker1
   virt-controller-7c9b...           1/1     Running   worker2
   virt-controller-7c9b...           1/1     Running   worker1
   virt-handler-2kq8d                1/1     Running   worker1
   virt-handler-9xw4z                1/1     Running   worker2
   virt-operator-5f4c...             1/1     Running   worker1
   virt-operator-5f4c...             1/1     Running   worker2
   ```
   How to read it: `virt-handler` is a DaemonSet, one per node that can run VMs. Both workers must have one. The control planes keep their `NoSchedule` taint, so nothing (including VMs) runs there. If the `kubectl wait` for KubeVirt times out, this usually names the component that isn't ready:
   ```bash
   kubectl -n kubevirt get kubevirt kubevirt -o yaml | grep -A5 conditions
   ```

   Check the Kubernetes version too. The server version should be one your KubeVirt release supports (the release notes for your pinned version name the range). Note it in `notes/week-26.md`:
   ```bash
   kubectl version
   ```

4. **Check node resources and storage.**
   ```bash
   kubectl get nodes -o custom-columns=NAME:.metadata.name,KVM:.status.allocatable.devices\\.kubevirt\\.io/kvm
   kubectl get sc
   kubectl get sc nfs-csi -o jsonpath='{.allowVolumeExpansion}{"\n"}'
   ```
   You should see something like:
   ```text Expected output, roughly
   NAME      KVM
   cp1       <none>
   cp2       <none>
   cp3       <none>
   worker1   1k
   worker2   1k

   NAME                PROVISIONER      RECLAIMPOLICY   VOLUMEBINDINGMODE   ALLOWVOLUMEEXPANSION   AGE
   nfs-csi (default)   nfs.csi.k8s.io   Delete          Immediate           true                   15w
   true
   ```
   How to read it: `1k` means "1000 VMs' worth of KVM access", a large token number; what matters is that it's there. `<none>` on the control planes is expected (no virt-handler there). `nfs-csi` is the default and uses the NFS provisioner, which supports RWX.

5. **Break it on purpose (read-only): how does KubeVirt say "this node can't run VMs"?** You saw it already in step 4: no `devices.kubevirt.io/kvm` on the control planes. Now look at the reason from KubeVirt's side:
   ```bash
   kubectl get nodes -L kubevirt.io/schedulable
   kubectl -n kubevirt logs ds/virt-handler --tail=40 | grep -i -E 'kvm|schedulable|device' | head
   ```
   You should see `kubevirt.io/schedulable=true` on the workers and nothing on the control planes. The virt-handler log lines mention registering the KVM device plugin. Write down in `notes/week-26.md`: if nesting were off, the workers would have no `kvm` resource, VMs would stay in `Scheduling`, and the launcher pod's events would say something like `Insufficient devices.kubevirt.io/kvm`.

6. **Commit.**
   ```bash
   git add clusters/lab-kubeadm notes && git commit -m "feat: kubevirt and cdi on lab-kubeadm"
   ```

**Break/fix.** Step 5 above: find how KubeVirt reports a node that cannot run VMs.

:::details Break/fix answer (try it first)
The node lacks the `devices.kubevirt.io/kvm` allocatable resource (and the `kubevirt.io/schedulable=true` label), so the scheduler can't place a launcher pod there. A launcher pod that can't be placed shows `Insufficient devices.kubevirt.io/kvm` in its events, and virt-handler's log on that node explains why the device is missing.
:::

### Check yourself

:::details What two things must be true for a KVM guest to run its own KVM guests?
The host's KVM module must have `nested` enabled, and the guest must see the CPU's virtualisation flag (`vmx`/`svm`), which `--cpu host-passthrough` provides.
:::

:::details Why does live migration need ReadWriteMany storage?
Only memory is copied; the disk stays where it is. During the switch-over both the source and target launcher pods, on different nodes, mount the same disk. Only an RWX volume allows that.
:::

:::details Why keep the `vms` namespace out of the Istio mesh for now?
To change one thing at a time. If migration fails, you want to know it's KubeVirt, not an interaction with ztunnel.
:::

:::details Why does a resize of an NFS-backed PVC not really limit the disk's size?
NFS has no per-folder quota, so the PVC size is a number Kubernetes records. The data can still grow until the whole export is full. Whether the resize request itself succeeds depends on the NFS CSI driver version.
:::

Docs: lm kvinst nested

## Day 4: Live migration
Goal: Live-migrate a VM between workers while it serves traffic, with `virtctl migrate`, a migration object, and a drain.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The VM manifest is in the reference solution at the end, annotated in Learn.
:::

### Learn (20 min)

#### The problem: move a running VM without anyone noticing
Yesterday's Learn explained the idea: copy the memory, share the disk, switch over in a blink. Today you do it three ways and measure the blink. The test is simple: a little pod asks the VM's web server for a page twice a second, and prints `ok` or `FAIL`. If live migration works, you'll see at most one or two `FAIL` lines per move.

#### The three ways to start a migration
1. **`virtctl migrate mig1`**: the quick way. It just creates the object in 2.
2. **A `VirtualMachineInstanceMigration` object** (VMIM, API `kubevirt.io/v1`): "please migrate VMI `mig1`". It's a one-shot request, like a Job: it runs once, ends `Succeeded` or `Failed`, and stays around as a record.
3. **A drain**, with `evictionStrategy: LiveMigrate` on the VM: KubeVirt creates the VMIM for you when the launcher pod is evicted. This is the one that matters in real life, because it's what a node upgrade does.

```yaml A migration request, annotated
apiVersion: kubevirt.io/v1
kind: VirtualMachineInstanceMigration
metadata:
  generateName: mig1-       # let Kubernetes add a random suffix; use kubectl create, not apply
spec:
  vmiName: mig1             # which running VMI to move; KubeVirt picks the target node
```

#### What you'll see while it runs
The VMIM moves through phases, roughly: `Pending` → `Scheduling` (the target launcher pod is being placed) → `Scheduled` → `PreparingTarget` → `TargetReady` → `Running` (memory copying) → `Succeeded`. For a short time you'll see **two** launcher pods for `mig1`, one on each worker. When it finishes, the old one goes `Completed`.

The VMI records the details in `status.migrationState`: source and target node, start and end times, and whether it completed or failed.

#### Why clients barely notice: masquerade and the Service
With masquerade networking (week 25), the guest always sees the same private address inside its launcher pod. The *pod* IP changes when the VM moves, because it's a new pod on a new node. A **Service** selects the VM by label, so its endpoint simply switches to the new pod. The watcher talks to the Service name `mig1-web`, so it follows automatically. A client holding a long-lived TCP connection straight to the old pod IP would be cut off, which is one more reason to always go through a Service.

#### What blocks a migration: `LiveMigratable`
Before starting, KubeVirt checks the VMI's `LiveMigratable` condition. Common reasons for `False`:
- a disk on a **ReadWriteOnce** PVC (`DisksNotLiveMigratable`): the target node can't mount it;
- a **bridge** interface on the pod network (`InterfaceNotLiveMigratable`): the guest owns the pod's IP, which can't move.

If it's `False`, `virtctl migrate` is refused, and the condition's message says why. Some newer KubeVirt releases can copy non-shared disks during a migration; if a ReadWriteOnce VM migrates anyway on your cluster, that's why, and the migration takes much longer.

#### The VM manifest, the parts that matter
```yaml mig1.yaml, annotated (selected lines)
spec:
  runStrategy: Always
  dataVolumeTemplates:
    - metadata: {name: mig1-root}
      spec:
        source: {http: {url: ...Rocky-10-GenericCloud...qcow2}}   # imported by CDI, as in week 24
        storage:
          storageClassName: nfs-csi
          accessModes: [ReadWriteMany]   # THE line that makes migration possible
          resources: {requests: {storage: 12Gi}}
  template:
    metadata:
      labels: {app: mig1}                # copied to the launcher pod; the Service selects it
    spec:
      evictionStrategy: LiveMigrate      # a drain migrates the VM instead of stopping it
      domain:
        devices:
          interfaces:
            - name: default
              masquerade: {}             # migratable; "bridge" on the pod network is not
```
The cloud-init part installs nginx and the guest agent, as you did for rocky1 in week 25.

#### Words you just met

| Word | Plain meaning |
|---|---|
| VMIM | `VirtualMachineInstanceMigration`: a one-shot "move this VMI" request |
| Source / target | The launcher pod (and node) the VM moves from / to |
| `migrationState` | Where the VMI records the last migration's details |
| `generateName` | Let the API add a random suffix to the name; needs `kubectl create` |
| Downtime | The short pause while the last memory pages and CPU state move |

### Do
1. **Create the namespace and the migratable VM.** Put your public key in the cloud-init part of the reference manifest at the end of today, save it as `clusters/lab-kubeadm/vms/mig1.yaml`, and apply:
   ```bash
   kubectl config use-context lab-kubeadm
   kubectl create namespace vms
   kubectl apply -f clusters/lab-kubeadm/vms/mig1.yaml
   kubectl -n vms get dv -w
   ```
   You should see `mig1-root` go `ImportScheduled` → `ImportInProgress` with a rising percentage → `Succeeded`. Over NFS inside nested VMs this can take 5 to 15 minutes. Stop the watch with `Ctrl+C`, then wait for the VM:
   ```bash
   kubectl -n vms wait vmi mig1 --for condition=Ready --timeout=20m
   kubectl -n vms get vmi mig1 -o jsonpath='{.status.nodeName}{" "}{range .status.conditions[*]}{.type}={.status} {end}{"\n"}'
   ```
   You should see something like `worker1 Ready=True LiveMigratable=True AgentConnected=True ...`. If `wait` says `not found`, the VMI hasn't been created yet (the VM waits for its disk); run it again. If the DataVolume stays `Pending`, describe the PVC to see why; the usual cause is the NFS export or firewall from week 11:
   ```bash
   kubectl -n vms describe pvc mig1-root
   ```

2. **Start continuous traffic and leave it running.** In a second terminal:
   ```bash
   kubectl -n vms run watcher --image=busybox --restart=Never -- sh -c 'while true; do wget -qO- -T 1 http://mig1-web >/dev/null && echo "$(date +%T) ok" || echo "$(date +%T) FAIL"; sleep 0.5; done'
   kubectl -n vms logs -f watcher
   ```
   You should see a steady stream of `ok` lines. If every line says `FAIL`, nginx isn't up yet in the guest (cloud-init takes a minute or two after boot) or the Service selector doesn't match. This should list one address:
   ```bash
   kubectl -n vms get endpoints mig1-web
   ```

3. **Migrate with virtctl.** Back in the first terminal:
   ```bash
   virtctl -n vms migrate mig1
   kubectl -n vms get vmim -w
   ```
   You should see `VM mig1 was scheduled to migrate`, then the VMIM's phase change roughly as in Learn, ending `Succeeded` after 10 to 60 seconds. `Ctrl+C`, then look at where it went:
   ```bash
   kubectl -n vms get pods -l vm.kubevirt.io/name=mig1 -o wide
   kubectl -n vms get vmi mig1 -o jsonpath='{.status.migrationState}' | jq '{startTimestamp,endTimestamp,sourceNode,targetNode,completed}'
   ```
   You should see two launcher pods, the old one `Completed` on `worker1` and the new one `Running` on `worker2`, and:
   ```text Expected output, roughly
   {
     "startTimestamp": "2026-12-17T10:02:11Z",
     "endTimestamp": "2026-12-17T10:02:29Z",
     "sourceNode": "worker1",
     "targetNode": "worker2",
     "completed": true
   }
   ```
   Now look at the watcher's terminal: count the `FAIL` lines around that time. Zero to two is normal. If the VMIM ends `Failed`, describe it (put your VMIM's name in place of `<name>`); that and the events of the *target* launcher pod usually say why (for example the target couldn't mount the disk):
   ```bash
   kubectl -n vms describe vmim <name>
   ```

4. **Migrate back with a VMIM object, then with a drain.**
   ```bash
   kubectl -n vms create -f - <<'EOF'
   apiVersion: kubevirt.io/v1
   kind: VirtualMachineInstanceMigration
   metadata:
     generateName: mig1-
   spec:
     vmiName: mig1
   EOF
   kubectl -n vms get vmim -w
   ```
   You should see `virtualmachineinstancemigration.kubevirt.io/mig1-x7k2p created` and it run to `Succeeded`, with mig1 back on `worker1`. (`kubectl apply` would refuse `generateName`; that's why it's `create`.) Now the real-life way, a drain of the node it's on:
   ```bash
   NODE=$(kubectl -n vms get vmi mig1 -o jsonpath='{.status.nodeName}')
   kubectl drain $NODE --ignore-daemonsets --delete-emptydir-data --timeout=10m
   kubectl -n vms get vmi mig1 -o jsonpath='{.status.nodeName}{"\n"}'
   kubectl uncordon $NODE
   ```
   You should see the drain print `error when evicting ... will retry` a few times for the launcher pod (that's KubeVirt refusing while it migrates), then `evicted` and `node/worker1 drained`. The VMI is now on the other worker. Compare with Day 2: same strategy, same drain, but this time there was somewhere to go. Count the `FAIL` lines for each migration and write them in `notes/week-26.md`. Other pods on the drained node were evicted too; after the uncordon, check that nothing is stuck (this should print only the header line):
   ```bash
   kubectl get pods -A -o wide | grep -v Running
   ```

5. **Break it on purpose: a disk that can't move.** Create a small VM `nomig` with a ReadWriteOnce data disk:
   ```bash
   kubectl -n vms apply -f - <<'EOF'
   apiVersion: kubevirt.io/v1
   kind: VirtualMachine
   metadata:
     name: nomig
   spec:
     runStrategy: Always
     dataVolumeTemplates:
       - metadata: {name: nomig-data}
         spec:
           source: {blank: {}}
           storage:
             storageClassName: nfs-csi
             accessModes: [ReadWriteOnce]      # the problem
             resources: {requests: {storage: 1Gi}}
     template:
       spec:
         domain:
           memory: {guest: 256Mi}
           devices:
             disks:
               - {name: root, disk: {bus: virtio}}
               - {name: data, disk: {bus: virtio}}
         volumes:
           - name: root
             containerDisk: {image: quay.io/kubevirt/cirros-container-disk-demo}
           - name: data
             dataVolume: {name: nomig-data}
   EOF
   kubectl -n vms wait vm nomig --for condition=Ready --timeout=5m
   kubectl -n vms get vmi nomig -o jsonpath='{.status.conditions[?(@.type=="LiveMigratable")]}' | jq
   virtctl -n vms migrate nomig
   ```
   You should see the condition `"status": "False"`, `"reason": "DisksNotLiveMigratable"` and a message like `cannot migrate VMI: PVC nomig-data is not shared, live migration requires that all PVCs must be shared (using ReadWriteMany access mode)`. `virtctl migrate` is refused with an error repeating that reason. What it teaches: the storage *server* (NFS) could be shared, but the PVC's access mode is the promise Kubernetes and KubeVirt go by. If your release migrates `nomig` anyway, it copied the disk (see Learn); note how long it took. Clean up:
   ```bash
   kubectl -n vms delete vm nomig
   ```

6. **Commit and write up.** Stop the watcher (`Ctrl+C` in its terminal, then delete its pod), write the timings and failure counts in `notes/week-26.md`, and commit:
   ```bash
   kubectl -n vms delete pod watcher
   git add clusters/lab-kubeadm notes && git commit -m "feat: live migration on lab-kubeadm"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml clusters/lab-kubeadm/vms/mig1.yaml
apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata:
  name: mig1
  namespace: vms
spec:
  runStrategy: Always
  dataVolumeTemplates:
    - metadata:
        name: mig1-root
      spec:
        source:
          http:
            url: https://dl.rockylinux.org/pub/rocky/10/images/x86_64/Rocky-10-GenericCloud-Base.latest.x86_64.qcow2
        storage:
          storageClassName: nfs-csi
          accessModes: [ReadWriteMany]
          resources:
            requests:
              storage: 12Gi
  template:
    metadata:
      labels:
        app: mig1
    spec:
      evictionStrategy: LiveMigrate
      domain:
        cpu:
          cores: 1
        memory:
          guest: 2Gi
        devices:
          disks:
            - name: root
              disk: {bus: virtio}
            - name: cloudinit
              disk: {bus: virtio}
          interfaces:
            - name: default
              masquerade: {}
      networks:
        - name: default
          pod: {}
      volumes:
        - name: root
          dataVolume:
            name: mig1-root
        - name: cloudinit
          cloudInitNoCloud:
            userData: |
              #cloud-config
              ssh_authorized_keys:
                - ssh-ed25519 AAAA...your-public-key... you@rocky
              packages: [nginx, qemu-guest-agent]
              runcmd:
                - [systemctl, enable, --now, nginx]
                - [systemctl, enable, --now, qemu-guest-agent]
---
apiVersion: v1
kind: Service
metadata:
  name: mig1-web
  namespace: vms
spec:
  selector:
    app: mig1
  ports:
    - port: 80
```
:::

### Check yourself

:::details How many requests failed during each migration, and why weren't there more?
Usually zero to two. The VM keeps running while its memory is copied; it only pauses for a fraction of a second at the switch-over. The Service then points at the new launcher pod, so the watcher's next request reaches the new location.
:::

:::details What condition must be true before a VMI can migrate, and where do you read why it isn't?
`LiveMigratable` must be `True`. If it isn't, its `reason` and `message` in `status.conditions` of the VMI say why, for example a ReadWriteOnce PVC.
:::

:::details What did the drain do differently for `mig1` than for rocky1 on Day 2?
The same strategy (`LiveMigrate`) refused the eviction both times. On lab-kubeadm there was a second worker with access to the same RWX disk, so the migration succeeded and the drain could finish. On single-node lab-k3s it couldn't, so the drain hung.
:::

:::details Why use `kubectl create` and not `kubectl apply` for the VMIM?
It uses `generateName`, so it has no fixed name, and `apply` needs a name to track the object. Each migration is a new, one-shot object.
:::

Docs: lm kvmaint kvsvc

## Day 5: A VM beside a pod
Goal: Run PostgreSQL in rocky1 on its data disk, and connect a containerized app on lab-k3s to it by Service name.

:::note
**Outside reading needed today: none.** The PostgreSQL setup script is given in full (annotated) at the end of the day, with an explanation of every line in Learn.
:::

### Learn (20 min)

#### The problem: old and new, side by side
The most common real reason to run VMs on Kubernetes is not "VMs are better". It's that a company has a service that isn't ready for containers (a database on a particular OS, a licensed product, a legacy app) and lots of new containerized apps that need to talk to it. Running both on one platform means one network, one set of Services and DNS names, one set of NetworkPolicies, one way of deploying. Today you build the smallest version: PostgreSQL inside rocky1, and a containerized app that writes to it.

#### The shop and the warehouse
Picture a modern shop (the containerized app) and an old warehouse (the database in a VM) on the same industrial estate.
- The shop doesn't care what the warehouse is built from. It just needs an **address** that doesn't change: the Service name `rocky1-db`.
- The estate has a **gate guard** (NetworkPolicy) who checks every delivery. Since week 25 the guard's rule for `vms` is "nobody comes in unless listed" (default deny for ingress), and rocky1 may only send out DNS lookups. Today you also lock down what the shop may send out. So you list the route at **both** ends: the shop may send out to the warehouse on port 5432 (egress from `notes`, plus DNS so it can look up the name), and the warehouse may receive from the shop on port 5432 (ingress to `rocky1`).
- The warehouse keeps its stock in a separate **storeroom** (the data disk at `/data`), so rebuilding the warehouse building (the root disk or the VM object) doesn't lose the stock.

Where the analogy breaks: the guard in Kubernetes stands at both ends separately. A rule at one end alone isn't enough when both ends are locked down.

#### Why the database goes on the data disk
In week 24 you gave rocky1 a separate data disk, mounted at `/data`, from a standalone DataVolume. PostgreSQL normally keeps its files in `/var/lib/pgsql/data` on the root disk. Point it at `/data/pgsql` instead, and the database survives deleting and recreating the VM, or even rebuilding the root disk from the image.

#### SELinux, once more
Rocky runs SELinux, which labels every file with a type and only lets each program touch files of the right types. PostgreSQL may only use files labelled `postgresql_db_t`. A new folder `/data/pgsql` gets a generic label, so PostgreSQL would fail to start with `Permission denied` even though the Unix permissions look fine. This is the same problem you met in week 6, when a hostPath folder needed `chcon -t container_file_t` before a container could write to it. Here you use the permanent version: `semanage fcontext` records the rule ("files under `/data/pgsql` should be `postgresql_db_t`"), and `restorecon` applies it. Unlike `chcon`, it survives a full relabel.

#### Guest setup as a script in git
Installing PostgreSQL by hand in the VM would be invisible to git, exactly the problem cloud-init solved for nginx in week 25. A database setup is longer and has to be safe to repeat, so you keep it as a script in the repo, copy it into the VM and run it. **Idempotent** means running it twice is harmless: each step checks first ("does the role exist?") before acting.

```bash pg-setup.sh, annotated (key lines)
: "${APP_PW:?set APP_PW}"                # stop at once if no password was passed in
dnf install -y -q postgresql-server policycoreutils-python-utils   # the server, and semanage
mkdir -p /data/pgsql                      # data folder on the data disk
semanage fcontext -a -t postgresql_db_t '/data/pgsql(/.*)?' || true   # SELinux rule (|| true: already exists is fine)
restorecon -R /data/pgsql                 # apply the label
# a systemd drop-in tells the postgresql service where its data lives
printf '[Service]\nEnvironment=PGDATA=/data/pgsql\n' > /etc/systemd/system/postgresql.service.d/pgdata.conf
if [ ! -f /data/pgsql/PG_VERSION ]; then  # only initialise an empty folder, never wipe a real one
  postgresql-setup --initdb
  echo "listen_addresses = '*'" >> /data/pgsql/postgresql.conf     # listen beyond localhost
  echo "host all all 0.0.0.0/0 scram-sha-256" >> /data/pgsql/pg_hba.conf   # password logins from anywhere
fi
```
`0.0.0.0/0` in `pg_hba.conf` looks wide, but the database is reachable only through the pod network, where the NetworkPolicy decides who gets to port 5432. (Masquerade may also change the source address the guest sees, so a narrow range here could block the app by surprise.)

#### How the app finds the database
The app pod uses the standard PostgreSQL environment variables, which `psql` reads automatically:

| Variable | Value | Meaning |
|---|---|---|
| `PGHOST` | `rocky1-db` | the Service name; DNS turns it into the Service IP |
| `PGUSER` | `app` | login role |
| `PGDATABASE` | `app` | database name |
| `PGPASSWORD` | from Secret `notes-db` | password, never written in the manifest |

If the database ever moved into a pod, you'd point the Service at the new pod (or name a new Service `rocky1-db`) and the app wouldn't change at all.

#### Words you just met

| Word | Plain meaning |
|---|---|
| `postgresql_db_t` | The SELinux type PostgreSQL's data files must have |
| `semanage fcontext` | Record a permanent SELinux labelling rule for a path |
| `restorecon` | Apply the recorded labels to existing files |
| systemd drop-in | A small file that overrides part of a service unit |
| Idempotent | Safe to run again; the second run changes nothing |

### Do
1. **Write and run the setup script.** Switch back to lab-k3s. Save the reference `apps/vms/rocky1/pg-setup.sh` from the end of today (read every line against the annotated version first), then copy it in and run it with a password of your choice. Since week 25 Day 5, rocky1's only egress rule is `allow-dns`, so `dnf` can't reach the package mirrors; delete that policy for the install (step 2's `kubectl apply -k` puts it back):
   ```bash
   kubectl config use-context lab-k3s
   cd ~/k8s-lab
   kubectl -n vms delete networkpolicy allow-dns
   virtctl -n vms scp -i ~/.ssh/id_ed25519 apps/vms/rocky1/pg-setup.sh lab@vm/rocky1:/tmp/
   read -rs APP_PW
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c "sudo APP_PW='$APP_PW' bash /tmp/pg-setup.sh"
   ```
   `read -rs` waits for you to type the password without showing it; press Enter after it. You should see dnf finish quietly, then lines like `Initializing database in '/data/pgsql'`, `Initialized, logs are in /var/lib/pgsql/initdb_postgresql.log`, `CREATE ROLE`. Run the same `ssh` line a second time: it should finish with no `CREATE` lines. That's idempotence.

   Check it's listening and labelled:
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'sudo ss -ltnp | grep 5432; ls -Zd /data/pgsql'
   ```
   You should see `LISTEN 0 ... 0.0.0.0:5432` and `system_u:object_r:postgresql_db_t:s0 /data/pgsql`. If `systemctl` reported PostgreSQL failed, read its log inside the guest; `Permission denied` on `/data/pgsql` means the SELinux step didn't apply:
   ```bash
   sudo journalctl -u postgresql -n 20
   ```

2. **Add the Service and the two NetworkPolicies.** In `apps/vms/rocky1/`, add `db-svc.yaml`: Service `rocky1-db`, selector `app: rocky1`, port 5432. In `apps/vms/netpol/policies.yaml`, add `rocky1-db` (ingress to `app: rocky1` on TCP 5432 from pods labelled `app: notes`) and `notes-egress` (egress from `app: notes` to `app: rocky1` on TCP 5432, and to CoreDNS on 53 UDP and TCP as in week 25's `allow-dns`). Add `db-svc.yaml` to `apps/vms/rocky1/kustomization.yaml`, then:
   ```bash
   kubectl apply -k apps/vms
   kubectl -n vms get svc rocky1-db
   kubectl -n vms get endpoints rocky1-db
   ```
   You should see the Service with a `10.43.x.x` cluster IP, and one endpoint `10.42.x.x:5432` (rocky1's launcher pod). No endpoints means the selector doesn't match rocky1's template labels. If you kept a `ports:` list on rocky1's masquerade interface after week 25's break-it, add 5432 to it, or the VM never sees the traffic.

3. **Create the Secret and deploy the client.** Save the reference `deploy.yaml` as `apps/vms/notes/deploy.yaml`, add a `kustomization.yaml` beside it that lists it, and add `notes` to the `resources` of `apps/vms/kustomization.yaml`, so the gate's one command includes the app. Then:
   ```bash
   kubectl -n vms create secret generic notes-db --from-literal=PGPASSWORD="$APP_PW"
   unset APP_PW
   kubectl -n vms apply -f apps/vms/notes/deploy.yaml
   kubectl -n vms logs -f deploy/notes
   ```
   You should see `CREATE TABLE` once, then a growing number every 5 seconds: `1`, `2`, `3`... `Ctrl+C` to stop following. If you see `db unreachable` with `could not translate host name "rocky1-db"`, DNS is blocked: check `notes-egress` also allows port 53 to CoreDNS. `Connection timed out` means a NetworkPolicy is missing (step 2). `password authentication failed` means the Secret doesn't match the password you passed to the script.

4. **Prove the connection survives VM operations.** Watch the log in one terminal:
   ```bash
   kubectl -n vms logs -f deploy/notes
   ```
   In another terminal, restart the VM:
   ```bash
   virtctl -n vms restart rocky1
   ```
   You should see `db unreachable` lines for a minute or so while the guest reboots, then the count carry on from where it was. Now the bigger test: delete the VM object (not its disks) and recreate it from git:
   ```bash
   kubectl -n vms delete vm rocky1
   kubectl -n vms get dv           # rocky1-os and rocky1-files are still there
   kubectl apply -k apps/vms
   kubectl -n vms wait vm rocky1 --for condition=Ready --timeout=10m
   ```
   You should see the count continue again, not restart at 1. The database files were on `/data`, on the standalone `rocky1-files` DataVolume.

5. **Break it on purpose: lose the label.** Change the pod template label in `apps/vms/notes/deploy.yaml` from `app: notes` to `app: notes2` (change the `selector.matchLabels` too, or the apply is rejected, as you learned in week 1). Apply and watch the log of the new pod:
   ```bash
   kubectl -n vms apply -f apps/vms/notes/deploy.yaml
   kubectl -n vms logs -f deploy/notes
   ```
   You should see `db unreachable` after a pause, with a timeout error. `rocky1-db` only admits `app: notes`, so rocky1's end drops the packets. (`notes-egress` no longer selects the pod at all, so its outbound side is open again; the receiving end is enough to block it.) Put `app: notes` back and apply.

6. **Commit.** The password is in the cluster's Secret only, not in git.
   ```bash
   git add apps/vms && git commit -m "feat: notes app using postgres in rocky1"
   ```

:::details Stuck? Reference solution (write yours first)
```bash apps/vms/rocky1/pg-setup.sh
#!/bin/bash
# Run inside rocky1 as root: sudo APP_PW='...' bash pg-setup.sh. Safe to run again.
set -euo pipefail
: "${APP_PW:?set APP_PW to the app user's password}"
dnf install -y -q postgresql-server policycoreutils-python-utils
mkdir -p /data/pgsql && chown postgres:postgres /data/pgsql && chmod 700 /data/pgsql
semanage fcontext -a -t postgresql_db_t '/data/pgsql(/.*)?' 2>/dev/null || true
restorecon -R /data/pgsql
mkdir -p /etc/systemd/system/postgresql.service.d
printf '[Service]\nEnvironment=PGDATA=/data/pgsql\n' > /etc/systemd/system/postgresql.service.d/pgdata.conf
systemctl daemon-reload
if [ ! -f /data/pgsql/PG_VERSION ]; then
  PGSETUP_INITDB_OPTIONS="--auth-host=scram-sha-256" postgresql-setup --initdb
  echo "listen_addresses = '*'" >> /data/pgsql/postgresql.conf
  echo "host all all 0.0.0.0/0 scram-sha-256" >> /data/pgsql/pg_hba.conf
fi
systemctl enable --now postgresql
sudo -u postgres psql -tc "SELECT 1 FROM pg_roles WHERE rolname='app'" | grep -q 1 || \
  sudo -u postgres psql -c "CREATE ROLE app LOGIN PASSWORD '${APP_PW}'"
sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='app'" | grep -q 1 || \
  sudo -u postgres createdb -O app app
```
The password reaches the script through the environment, so the file in git holds no secret. (It does appear briefly in the guest's process list while the script runs; for a lab that's acceptable. Week 29 moves secrets into encrypted files.)
```yaml apps/vms/rocky1/db-svc.yaml
apiVersion: v1
kind: Service
metadata:
  name: rocky1-db
  namespace: vms
spec:
  selector:
    app: rocky1
  ports:
    - name: postgres
      port: 5432
```
```yaml Add to apps/vms/netpol/policies.yaml
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: rocky1-db
  namespace: vms
spec:
  podSelector:
    matchLabels: {app: rocky1}
  policyTypes: [Ingress]
  ingress:
    - from:
        - podSelector:
            matchLabels: {app: notes}
      ports:
        - {protocol: TCP, port: 5432}
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: notes-egress
  namespace: vms
spec:
  podSelector:
    matchLabels: {app: notes}
  policyTypes: [Egress]
  egress:
    - to:
        - podSelector:
            matchLabels: {app: rocky1}
      ports:
        - {protocol: TCP, port: 5432}
    - to:
        - namespaceSelector:
            matchLabels: {kubernetes.io/metadata.name: kube-system}
          podSelector:
            matchLabels: {k8s-app: kube-dns}
      ports:
        - {protocol: UDP, port: 53}
        - {protocol: TCP, port: 53}
```
```yaml apps/vms/notes/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - deploy.yaml
```
```yaml apps/vms/notes/deploy.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: notes
  namespace: vms
spec:
  replicas: 1
  selector:
    matchLabels: {app: notes}
  template:
    metadata:
      labels: {app: notes}
    spec:
      containers:
        - name: notes
          image: docker.io/library/postgres:17
          env:
            - {name: PGHOST, value: rocky1-db}
            - {name: PGUSER, value: app}
            - {name: PGDATABASE, value: app}
            - name: PGPASSWORD
              valueFrom:
                secretKeyRef: {name: notes-db, key: PGPASSWORD}
          command: ["sh", "-c"]
          args:
            - |
              psql -c "CREATE TABLE IF NOT EXISTS notes (id serial, at timestamptz default now())" || true
              while true; do
                psql -qtAc "INSERT INTO notes DEFAULT VALUES; SELECT count(*) FROM notes" || echo "db unreachable"
                sleep 5
              done
```
The container only uses the `psql` client from the `postgres` image; the server in the image never starts because `command` replaces it.
:::

### Check yourself

:::details How does the containerized app find the database, and what would change if the database moved into a pod?
Through the Service name `rocky1-db` in `PGHOST`, which DNS resolves to the Service IP, which forwards to rocky1's launcher pod. If the database moved into a pod, only the Service's selector (or which object carries the name) would change; the app's manifest would not.
:::

:::details Why does the row count survive deleting and recreating the VM?
PostgreSQL's files are on `/data/pgsql`, on the standalone `rocky1-files` DataVolume, which isn't deleted with the VM object. The recreated VM attaches the same disk, and the systemd drop-in in the guest (on the root disk, also kept) points PostgreSQL at it.
:::

:::details Which two NetworkPolicies does the app's traffic need, and why two?
`rocky1-db` lets rocky1 receive from `notes` on 5432, which it needs because every pod in `vms` is under default deny for ingress (week 25). `notes-egress` lets the `notes` pod send to rocky1 on 5432 (and to DNS); once an egress policy selects a pod, it may only send what is listed. Each policy opens one end.
:::

:::details Why `semanage fcontext` plus `restorecon` instead of `chcon`?
`chcon` changes the label on the files now, but a full relabel would put it back. `semanage fcontext` records a rule, and `restorecon` applies it; the rule survives relabels and also covers files created later.
:::

Docs: kvsvc kvnp kvdisks

## Day 6 (weekend): Phase 6 gate and tag
Goal: Pass the VM beside a pod gate from git, tag it, and leave both clusters in a known state. Allow about 3 hours.

:::note
**Outside reading needed today: none.** This is a test of what you built. Each step reminds you of the idea it relies on, and worked answers are in the hidden boxes.
:::

### Learn (10 min)

#### What the gate asks
*"A VM with an imported root disk and a data disk, reachable by name through a Service from a normal pod, defined entirely in git manifests, and recoverable after you delete and recreate it."*

Break it into pieces and you can name the file behind each one:

| Gate piece | Where it lives |
|---|---|
| imported root disk | `apps/vms/rocky1/root-dv.yaml` (CDI imported the Rocky image in week 24; this file cloned that disk) |
| data disk | `apps/vms/rocky1/data-dv.yaml` |
| the VM | `apps/vms/rocky1/vm.yaml`, sized by `apps/vms/sizing/` |
| reachable by name | `apps/vms/rocky1/svc.yaml`, `db-svc.yaml` (and the Ingress) |
| from a normal pod | `apps/vms/notes/deploy.yaml`, allowed by `apps/vms/netpol/` |
| software in the guest | cloud-init in `vm.yaml`, plus `apps/vms/rocky1/pg-setup.sh` |
| one command | `apps/vms/kustomization.yaml` (`kubectl apply -k apps/vms`) |

#### What "recoverable" really means
The VM object coming back is the easy part. Recoverable means the **data** comes back too. That's why week 24 made the root and data disks standalone DataVolumes, not `dataVolumeTemplates` owned by the VM: deleting the VM doesn't delete them. Today you delete everything *except* the disks and rebuild. (Deleting the disks too would be a different test, "rebuild from nothing", which needs a way to recreate the root disk and a backup of `/data`. That's week 30.)

#### `kubectl diff`: is the cluster the same as git?
This command renders your kustomization and asks the API server "what would change if I applied this?":

```bash
kubectl diff -k apps/vms
```

No output means the cluster already matches git. Any output is drift: either something changed in the cluster by hand (put it in git or undo it), or something in git was never applied. Run it before the gate so the rebuild tests what's in git, not what's in your memory.

#### Leaving clusters in a known state
Next week starts GitOps. Both clusters should be in a state you can describe in one sentence: lab-k3s runs rocky1 and the notes app from `apps/vms`; lab-kubeadm runs KubeVirt with `mig1` stopped, its manifest in `clusters/lab-kubeadm/vms/`.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Gate | The test that ends a phase; pass it before moving on |
| `kubectl diff` | Show what an apply would change, without changing anything |
| Annotated tag | A named, dated, signed-off marker on a commit, made with `git tag -a` |

### Do
1. **Check the repo holds everything, and the cluster matches it.**
   ```bash
   kubectl config use-context lab-k3s
   cd ~/k8s-lab
   kubectl kustomize apps/vms | grep -E '^kind:' | sort | uniq -c
   kubectl diff -k apps/vms
   ```
   You should see counts like `2 DataVolume`, `1 Deployment`, `1 Ingress`, several `NetworkPolicy`, `3 Service` (or however many you made), `2 VirtualMachineInstancetype`, `1 VirtualMachinePreference`, `1 VirtualMachine`. If the `Deployment` (notes) or `VirtualMachineInstancetype` lines are missing, a `kustomization.yaml` doesn't list that folder yet. Then `kubectl diff` should print nothing. If it prints a diff, read the `-` lines (cluster) and `+` lines (git): decide which is right, fix git or re-apply, and run it again until it's silent.

   `pg-setup.sh` isn't a Kubernetes object, so it won't appear; check it's committed:
   ```bash
   git ls-files apps/vms/rocky1/
   ```

2. **Delete and rebuild, keeping the disks.** Note the current row count first, then delete by name (not with `delete -k`, which would delete the DataVolumes too):
   ```bash
   kubectl -n vms logs deploy/notes --tail=1
   kubectl -n vms delete vm rocky1
   kubectl -n vms delete svc rocky1-ssh rocky1-web rocky1-db
   kubectl -n vms delete ingress --all
   kubectl -n vms get dv,pvc
   kubectl apply -k apps/vms
   kubectl -n vms wait vm rocky1 --for condition=Ready --timeout=10m
   ```
   You should see the DataVolumes and PVCs still `Succeeded`/`Bound` after the delete, and the apply recreate the VM, Services and Ingress (`created`) and leave the rest `unchanged`. Use your own Service names if they differ.

3. **Prove each part of the gate.**
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'lsblk; df -h /data; cat /data/proof.txt'
   kubectl -n vms run gate --rm -it --restart=Never --labels=role=admin --image=busybox -- nc -zv -w 3 rocky1-ssh 22
   kubectl -n vms logs deploy/notes --tail=3
   ```
   You should see the root disk (around 12G) and the data disk (around 5G, or 8G if week 24's expansion worked) in `lsblk`, beside the tiny cloud-init disk, with the data disk mounted on `/data`, week 24's `proof.txt`, then `rocky1-ssh (10.43.x.x:22) open` from a normal pod, and the notes count carrying on above the number you wrote down. (The `role=admin` label is what week 25's `rocky1-ssh` policy allows; the notes app proves `rocky1-db` by name.)

   If `/data` is empty or not mounted, check `/etc/fstab` in the guest still has the `virtio-data1` line from week 24, and that the VM's data disk still has `serial: data1`.

4. **Write up.** Tick the gate checklist on the phase 6 page. Write `notes/phase-06.md`: what you built, the recovery procedure (the commands in step 2, plus the manual parts: the `rocky1-tls` and `notes-db` Secrets, and running `pg-setup.sh` on a brand-new data disk), and what you'd do differently with real VMs.

5. **Leave lab-kubeadm in a known state.** Stop `mig1` to free memory, but keep its manifest:
   ```bash
   kubectl config use-context lab-kubeadm
   virtctl -n vms stop mig1
   kubectl -n vms get vm mig1
   kubectl config use-context lab-k3s
   ```
   You should see `STATUS Stopped`. `virtctl stop` sets the VM's `runStrategy` to `Halted` in the cluster; your file still says `Always`. Write that drift in your notes: week 28 shows how a GitOps tool reacts to it.

6. **Merge and tag.**
   ```bash
   git add . && git commit -m "notes: phase 6 gate passed" && git push -u origin phase-06/week-26-vm-operations
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   git tag -a phase-06-complete -m "Phase 6: VM beside a pod gate passed" && git push origin phase-06-complete
   git ls-remote --tags origin | grep phase-06
   ```
   You should see the pull request URL, then the merge, then your tag listed on `origin`. If pushing the tag says it already exists, you tagged before; check that it points at the merged commit:
   ```bash
   git show phase-06-complete
   ```

**Break/fix.** Delete rocky1's VM, Services and Ingress and re-apply; compare with the gate list.

:::details Break/fix answer (try it first)
Anything missing after the re-apply was never committed or isn't listed in a `kustomization.yaml`. Typical culprits: a Service you created with `virtctl expose` and never wrote down, the `sizing` folder missing from `apps/vms/kustomization.yaml`, or a NetworkPolicy file not listed. Commit it, repeat step 2, and check the notes count continues.
:::

### Check yourself

:::details Could you recover rocky1 and its data from the repo and the NFS server if the VM object were deleted?
Yes: the VM, Services, Ingress, policies and sizing come from `kubectl apply -k apps/vms`, and the data is on the standalone `rocky1-files` DataVolume backed by `/srv/nfs/k3s`. Only the two Secrets are manual.
:::

:::details What's still manual in your VM setup, and where will GitOps help?
Applying the manifests (`kubectl apply -k`, which you will not type by hand much longer), creating the Secrets, and running `pg-setup.sh` on a fresh disk. GitOps (weeks 27 and 28) takes over the applying; week 29 takes over the Secrets. The in-guest script stays a deliberate manual step (or moves into cloud-init).
:::

:::details Why must you not use `kubectl delete -k apps/vms` for the rebuild test?
It deletes everything the kustomization lists, including the standalone DataVolumes, so you'd lose the data disk and the gate's "recoverable" part would fail for the wrong reason.
:::

:::details Is `phase-06-complete` on `origin`?
Check with this:

```bash
git ls-remote --tags origin | grep phase-06
```

If it isn't listed, push it:

```bash
git push origin phase-06-complete
```
:::

Docs: kvdisks kvsvc lm
