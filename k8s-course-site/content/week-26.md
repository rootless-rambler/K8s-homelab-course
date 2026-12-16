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
Days 1, 2, 5 and 6 run on lab-k3s. Days 3 and 4 run on lab-kubeadm, because live migration needs at least two nodes and shared ReadWriteMany storage; lab-kubeadm's workers are KVM guests, so KubeVirt there needs nested virtualisation. You shut lab-kubeadm down in week 22; it comes back this week.

### What you'll have by Sunday
- Instance types and a preference in `apps/vms/sizing/`, used by rocky1.
- KubeVirt and CDI on lab-kubeadm, and a VM that live-migrates between `worker1` and `worker2`.
- A Deployment on lab-k3s talking to PostgreSQL in rocky1 by Service name, and the tag `phase-06-complete`.

## Day 1: Instance types and preferences
Goal: Replace rocky1's hand-written CPU and memory with an instance type and a preference, and see how changes to them are handled.

### Learn (25 min)
- An instance type (`instancetype.kubevirt.io/v1beta1`) defines a VM's resources, mainly CPU and memory, the way a cloud size like "small" or "medium" does. `VirtualMachineInstancetype` is namespaced; `VirtualMachineClusterInstancetype` is cluster-wide. A preference defines preferred settings such as disk bus or interface model, which the VM can override.
- Values in an instance type can't be overridden in the VM: if the VM sets CPU or memory as well, it's rejected. That's the point: sizes are chosen from a list, not hand-tuned per VM.
- When a VM starts using an instance type, KubeVirt stores a copy of it in a `ControllerRevision`, so later edits to the instance type don't change running VMs unexpectedly.
- KubeVirt can deploy a set of common instance types (such as the `u1` series) and preferences cluster-wide. Check the served API version and what's installed with `kubectl api-resources` before writing your own.
- **How to learn this:**
  - **Anchor:** Instance types and preferences separate size and guest defaults from the VM definition.
  - **Inspect or break:** `kubectl get virtualmachineclusterinstancetype,virtualmachinepreference` and the `instancetype` reference in the VM spec.
  - **Recall:** Say what a preference sets.
  - **Log and link:** Log revision surprises in `notes/mistakes.md`. Day 2 drains.
- **Tutorial (optional):** [Instance types and preferences - KubeVirt user guide](https://kubevirt.io/user-guide/user_workloads/instancetypes/). Go to: Versioning. Why: explains how instance type revisions are stored and referenced. About 10 min.

### Do
1. Start the branch on lab-k3s and see what exists:
   ```bash
   kubectl config use-context lab-k3s
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-06/week-26-vm-operations
   kubectl api-resources --api-group=instancetype.kubevirt.io
   kubectl get virtualmachineclusterinstancetypes 2>/dev/null | head
   kubectl get virtualmachineclusterpreferences 2>/dev/null | head
   ```
2. Write `apps/vms/sizing/` with two namespaced instance types in `vms`, `small` (1 vCPU, 2Gi) and `medium` (2 vCPU, 4Gi), and a preference `rocky` with virtio disks and interfaces.
3. Change rocky1 to use them: add `instancetype` and `preference` to the VM spec and remove `domain.cpu` and `domain.memory`. Apply, restart, and check:
   ```bash
   kubectl apply -f apps/vms/sizing/ && kubectl apply -f apps/vms/rocky1/vm.yaml
   virtctl -n vms restart rocky1
   kubectl -n vms get vm rocky1 -o jsonpath='{.spec.instancetype}{"\n"}{.status.instancetypeRef}{"\n"}'
   kubectl -n vms get controllerrevisions
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'nproc; free -g'
   ```
4. Resize: change rocky1 to `medium`, apply, and see what happens to the running VM (check the VM's conditions for `RestartRequired`), then restart and confirm the new size.
5. Break it on purpose: put `domain.memory.guest: 3Gi` back in the VM spec alongside the instance type and apply. Read the rejection. Then edit the `small` instance type itself to 3 vCPU and see whether a running VM using it changes.
6. Commit: `git add . && git commit -m "feat: instance types and preference for vms"`.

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
- What's the difference between an instance type and a preference?
- Why is a VM that sets its own memory alongside an instance type rejected?
- What protects running VMs from edits to the instance type they use?

Docs: kvit kvlife

## Day 2: Draining a node with VMs on it
Goal: See what each eviction strategy does to a VM when its node is drained, on a single-node cluster where there's nowhere to go.

### Learn (20 min)
- `kubectl drain` evicts pods through the eviction API, respecting PodDisruptionBudgets. A VM's launcher pod is evicted like any other pod, which stops the VM unless KubeVirt intervenes.
- A VM's `evictionStrategy` decides: `LiveMigrate` (KubeVirt creates a PDB so the eviction is blocked and migrates the VM instead), `LiveMigrateIfPossible` (migrate if the VM can be migrated, otherwise allow the shutdown), `External` (block and leave it to an outside tool), or `None` (allow the eviction; the VM stops). A cluster-wide default can be set in the KubeVirt resource.
- On a single node, a VM with `LiveMigrate` blocks the drain, because there's no other node to migrate to. With `None`, the VM is shut down and, with `runStrategy: Always`, waits as unschedulable until you uncordon.
- The KubeVirt docs show draining only VM pods with `--pod-selector=kubevirt.io=virt-launcher`.
- **How to learn this:**
  - **Anchor:** `evictionStrategy` decides what a drain does to a VM: LiveMigrate needs somewhere to go.
  - **Inspect or break:** `kubectl drain` on single-node lab-k3s and `kubectl get vmi`.
  - **Recall:** State what each strategy does.
  - **Log and link:** Log the hang in `notes/mistakes.md`. Day 3 prepares lab-kubeadm.
- **Tutorial (optional):** [Node maintenance - KubeVirt user guide](https://kubevirt.io/user-guide/cluster_admin/node_maintenance/). Go to: VirtualMachineInstance Eviction Behavior. Why: explains how each eviction strategy treats a VM during a drain. About 10 min.

### Do
1. Check rocky1's strategy and the cluster default:
   ```bash
   kubectl -n vms get vm rocky1 -o jsonpath='{.spec.template.spec.evictionStrategy}{"\n"}'
   kubectl -n kubevirt get kubevirt kubevirt -o jsonpath='{.spec.configuration.evictionStrategy}{"\n"}'
   kubectl -n vms get vmi rocky1 -o jsonpath='{range .status.conditions[*]}{.type}={.status} {end}{"\n"}'
   ```
   Note whether `LiveMigratable` is true on lab-k3s, and why.
2. Set `evictionStrategy: None` on rocky1, apply, and drain only VM pods:
   ```bash
   NODE=$(kubectl get nodes -o name | head -1)
   kubectl drain $NODE --pod-selector=kubevirt.io=virt-launcher --ignore-daemonsets --delete-emptydir-data --timeout=120s
   kubectl -n vms get vm,vmi
   ```
   The VM stops and its new VMI can't be scheduled. Uncordon (`kubectl uncordon $NODE`) and watch it start again.
3. Set `evictionStrategy: LiveMigrate` and drain again. Look at the PDB KubeVirt created (`kubectl -n vms get pdb`) and the drain's repeated messages. Interrupt the drain with `Ctrl+C`, read the VMI's events and any migration object, then uncordon.
4. Repeat with `LiveMigrateIfPossible` and note the difference on a node where migration is impossible.
5. Write a table in `notes/week-26.md`: strategy, what the drain did, what happened to the VM, and when you'd use each. Set rocky1 back to the strategy you want for the gate (`None` on a single node is honest) and commit.
6. Break it on purpose, safely: run a full `kubectl drain $NODE --ignore-daemonsets --delete-emptydir-data` on lab-k3s with a `LiveMigrate` VM and watch it hang. Then `kubectl uncordon $NODE`. This is what a node upgrade would do to you.

**Break/fix.** Step 6 above: drain a single-node cluster with a LiveMigrate VM.

:::details Break/fix answer (try it first)
The drain hangs, because the VM cannot migrate with nowhere to go and the eviction is refused. Uncordon to recover.
:::

### Check yourself
- Why does a `LiveMigrate` VM block a drain on a single-node cluster?
- What does KubeVirt create to block the eviction?
- Which strategy would you choose for a VM on a cluster where some VMs can migrate and some can't?

Docs: kvmaint drain pdb

## Day 3: Prepare lab-kubeadm for live migration
Goal: Bring lab-kubeadm back, confirm nested virtualisation works on the workers, and install KubeVirt and CDI there from the pinned manifests.

### Learn (25 min)
- Nested virtualisation lets a KVM guest run its own KVM guests. The host's KVM module must allow it (`nested` parameter), and the guest must see the CPU's virtualisation flag, which `--cpu host-passthrough` from week 8 gives it.
- Live migration copies a running VM's memory to a launcher pod on another node while it keeps running, then switches over. Disks aren't copied, so every disk must be on storage both nodes can use at once: ReadWriteMany. lab-kubeadm's default `nfs-csi` StorageClass provides it.
- lab-kubeadm has Istio ambient. Keep the `vms` namespace out of the mesh this week, so you're only testing KubeVirt.
- Keep the same KubeVirt version on both clusters by reusing the pinned manifests; check that lab-kubeadm's Kubernetes version is supported.
- **How to learn this:**
  - **Anchor:** Live migration needs two nodes, KVM on both and RWX storage.
  - **Inspect or break:** `kubectl get nodes -o yaml` for KVM resources and `virt-handler` logs.
  - **Recall:** List the three prerequisites.
  - **Log and link:** Log node problems in `notes/mistakes.md`. Day 4 migrates.
- **Tutorial (optional):** [Live Migration - KubeVirt user guide](https://kubevirt.io/user-guide/compute/live_migration/). Go to: Enabling the live-migration support. Why: lists the prerequisites and limitations to check before you migrate. About 10 min.

### Do
1. On the host, check nesting and start lab-kubeadm:
   ```bash
   cat /sys/module/kvm_intel/parameters/nested 2>/dev/null || cat /sys/module/kvm_amd/parameters/nested
   for vm in lb1 cp1 cp2 cp3 worker1 worker2; do sudo virsh start $vm 2>/dev/null; done
   kubectl config use-context lab-kubeadm
   kubectl get nodes -o wide
   ```
   If `nested` shows `N` or `0`, enable it with a modprobe option file (`options kvm_intel nested=1`), shut down all VMs, and reload the module. Your workers then need a cold restart (shut down and start), not a reboot.
2. On each worker, check KVM is available inside the guest:
   ```bash
   for w in worker1 worker2; do ssh $w 'grep -Ec "(vmx|svm)" /proc/cpuinfo; ls -l /dev/kvm; sudo dnf install -y -q libvirt-client >/dev/null; sudo virt-host-validate qemu | grep -E "hardware|/dev/kvm"'; done
   ```
3. Install KubeVirt and CDI on lab-kubeadm from the same pinned files, and make the folders for this cluster:
   ```bash
   mkdir -p clusters/lab-kubeadm/kubevirt
   cp clusters/lab-k3s/kubevirt/{kubevirt-operator.yaml,kubevirt-cr.yaml,VERSION,install.sh,uninstall.sh} clusters/lab-kubeadm/kubevirt/
   clusters/lab-kubeadm/kubevirt/install.sh
   kubectl apply --server-side -f clusters/lab-k3s/cdi/cdi-operator.yaml
   kubectl -n cdi rollout status deploy/cdi-operator
   kubectl apply --server-side -f clusters/lab-k3s/cdi/cdi-cr.yaml
   kubectl wait cdi cdi --for condition=Available --timeout=10m
   kubectl -n kubevirt get pods -o wide
   ```
   Check which nodes `virt-handler` runs on: both workers must have one. Control planes keep their taint, so VMs won't be scheduled there.
4. Check the node resources and storage: `kubectl get nodes -o custom-columns=NAME:.metadata.name,KVM:.status.allocatable.devices\\.kubevirt\\.io/kvm` and `kubectl get sc` (`nfs-csi` default, RWX capable).
5. Break it on purpose (read-only): look at `virt-handler`'s logs on a control plane node, or check what the node resources say about KVM on a node without `/dev/kvm`, and write down how KubeVirt tells you a node can't run VMs.
6. Commit: `git add . && git commit -m "feat: kubevirt and cdi on lab-kubeadm"`.

**Break/fix.** Step 5 above: find how KubeVirt reports a node that cannot run VMs.

:::details Break/fix answer (try it first)
The node lacks the `devices.kubevirt.io/kvm` resource and virt-handler logs explain why, so VMs do not schedule there.
:::

### Check yourself
- What two things must be true for a KVM guest to run its own KVM guests?
- Why does live migration need ReadWriteMany storage?
- Why keep the `vms` namespace out of the Istio mesh for now?

Docs: lm kvinst nested

## Day 4: Live migration
Goal: Live-migrate a VM between workers while it serves traffic, with `virtctl migrate`, a migration object, and a drain.

### Learn (20 min)
- A migration is started by creating a `VirtualMachineInstanceMigration` (VMIM) or with `virtctl migrate`. The VMI's `LiveMigratable` condition must be true; if not, its message explains why (often a ReadWriteOnce disk or a bridge interface on the pod network).
- Status shows progress in the VMI's `status.migrationState` and in the VMIM's phase. A new launcher pod appears on the target node; when it finishes, the old one completes.
- With masquerade, the VM keeps its in-guest IP, but its pod IP changes. Clients using a Service follow the new pod automatically; long-lived TCP connections to the old pod IP can break.
- `evictionStrategy: LiveMigrate` makes `kubectl drain` migrate VMs off a node rather than stop them.
- **How to learn this:**
  - **Anchor:** A migration is a VirtualMachineInstanceMigration object; source and target launcher pods overlap.
  - **Inspect or break:** `kubectl get vmim`, `virtctl migrate`, and a ping loop during it.
  - **Recall:** Describe the migration phases.
  - **Log and link:** Log failures in `notes/mistakes.md`. Day 5 pairs VM and pod.
- **Tutorial (optional):** [Live Migration](https://kubevirt.io/labs/kubernetes/migration). Go to: Migrate VM. Why: shows a service running in the VM while it migrates, which is a second way to check for downtime. About 20 min.

### Do
1. Create namespace `vms` on lab-kubeadm and a migratable VM `mig1`: a DataVolume template importing the Rocky 10 image into 12Gi of `nfs-csi` with `ReadWriteMany`, `evictionStrategy: LiveMigrate`, masquerade networking, nginx from cloud-init, and a Service `mig1-web`. Save it in `clusters/lab-kubeadm/vms/mig1.yaml`.
   ```bash
   kubectl create namespace vms
   kubectl apply -f clusters/lab-kubeadm/vms/mig1.yaml
   kubectl -n vms wait vmi mig1 --for condition=Ready --timeout=20m
   kubectl -n vms get vmi mig1 -o jsonpath='{.status.nodeName}{" "}{range .status.conditions[*]}{.type}={.status} {end}{"\n"}'
   ```
2. Start continuous traffic from a pod, through the Service, and leave it running:
   ```bash
   kubectl -n vms run watcher --image=busybox --restart=Never -- sh -c 'while true; do wget -qO- -T 1 http://mig1-web >/dev/null && echo "$(date +%T) ok" || echo "$(date +%T) FAIL"; sleep 0.5; done'
   kubectl -n vms logs -f watcher
   ```
3. Migrate with virtctl, watch, and check where it landed:
   ```bash
   virtctl -n vms migrate mig1
   kubectl -n vms get vmim -w
   kubectl -n vms get pods -l vm.kubevirt.io/name=mig1 -o wide
   kubectl -n vms get vmi mig1 -o jsonpath='{.status.migrationState}' | jq '{startTimestamp,endTimestamp,sourceNode,targetNode,completed}'
   ```
4. Migrate back by creating a VMIM object, then drain the node the VM is on and watch it move by itself:
   ```bash
   kubectl -n vms create -f - <<'EOF'
   apiVersion: kubevirt.io/v1
   kind: VirtualMachineInstanceMigration
   metadata:
     generateName: mig1-
   spec:
     vmiName: mig1
   EOF
   NODE=$(kubectl -n vms get vmi mig1 -o jsonpath='{.status.nodeName}')
   kubectl drain $NODE --ignore-daemonsets --delete-emptydir-data --timeout=10m
   kubectl uncordon $NODE
   ```
   Count the `FAIL` lines in the watcher's log for each migration.
5. Break it on purpose: create a VM `nomig` whose disk is ReadWriteOnce, and try `virtctl -n vms migrate nomig`. Read the `LiveMigratable` condition's reason and the rejection. Delete it.
6. Commit: `git add . && git commit -m "feat: live migration on lab-kubeadm"`. Write the timings and failures in `notes/week-26.md`.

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
- How many requests failed during each migration, and why weren't there more?
- What condition must be true before a VMI can migrate, and where do you read why it isn't?
- What did the drain do differently for `mig1` than for rocky1 on Day 2?

Docs: lm kvmaint kvsvc

## Day 5: A VM beside a pod
Goal: Run PostgreSQL in rocky1 on its data disk, and connect a containerized app on lab-k3s to it by Service name.

### Learn (20 min)
- A common reason to run VMs on Kubernetes is a service that isn't ready for containers, such as a database on a particular OS, next to new containerized apps. Both are on the same network, use the same Services and DNS, and the same NetworkPolicies.
- The database's data belongs on the data disk, so it survives a rebuild of the root disk. SELinux in the guest needs the right file context on the new data directory.
- Keep the guest setup in a script in git that's safe to run twice, so the VM's software is as reproducible as its manifest.
- **How to learn this:**
  - **Anchor:** A VM is just another Service backend, so pods reach it by name.
  - **Inspect or break:** `kubectl exec` from an app pod and `psql` through the Service.
  - **Recall:** Say how the app finds the database.
  - **Log and link:** Log connection errors in `notes/mistakes.md`. Day 6 is the gate.

### Do
1. Switch back to lab-k3s and write `apps/vms/rocky1/pg-setup.sh`, a script you run in the guest that installs `postgresql-server`, puts the data directory on `/data/pgsql` with the right SELinux context, listens on all addresses, allows password logins from the pod network, and creates a database and user `app`:
   ```bash
   kubectl config use-context lab-k3s
   virtctl -n vms scp -i ~/.ssh/id_ed25519 apps/vms/rocky1/pg-setup.sh lab@vm/rocky1:/tmp/
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'sudo bash /tmp/pg-setup.sh'
   ```
2. Add a Service `rocky1-db` on port 5432 and a NetworkPolicy that allows 5432 to rocky1 only from pods labelled `app: notes`.
3. Create the app's Secret (password from your script, not in git yet) and deploy a client: a Deployment `notes` using the `postgres` image that loops, inserting a row and counting rows:
   ```bash
   kubectl -n vms create secret generic notes-db --from-literal=PGPASSWORD='the-password-you-set'
   kubectl -n vms apply -f apps/vms/notes/deploy.yaml
   kubectl -n vms logs -f deploy/notes
   ```
4. Prove the connection survives VM operations: restart rocky1 and watch the app's errors and recovery in its log; then delete and recreate the VM from git, and check the row count continued from where it was (the data is on `/data`).
5. Break it on purpose: remove the `app: notes` label from the Deployment's pod template. Its connections time out because of the NetworkPolicy. Put it back.
6. Commit: `git add . && git commit -m "feat: notes app using postgres in rocky1"`.

:::details Stuck? Reference solution (write yours first)
```bash apps/vms/rocky1/pg-setup.sh
#!/bin/bash
# Run inside rocky1 as root. Safe to run again.
set -euo pipefail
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
  sudo -u postgres psql -c "CREATE ROLE app LOGIN PASSWORD 'change-me'"
sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='app'" | grep -q 1 || \
  sudo -u postgres createdb -O app app
```
Change the password in the script before you run it, and don't commit the real one: week 29 moves secrets into encrypted files.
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
          image: postgres:17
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
The `default-deny` egress policy from week 25 also applies to `notes`: allow its egress to rocky1 on 5432 as well as the ingress rule.
:::

### Check yourself
- How does the containerized app find the database, and what would change if the database moved into a pod?
- Why does the row count survive deleting and recreating the VM?
- Which two NetworkPolicies does the app's traffic need, and why two?

Docs: kvsvc kvnp kvdisks

## Day 6 (weekend): Phase 6 gate and tag
Goal: Pass the VM beside a pod gate from git, tag it, and leave both clusters in a known state. Allow about 3 hours.

### Learn (10 min)
- Gate: "A VM with an imported root disk and a data disk, reachable by name through a Service from a normal pod, defined entirely in git manifests, and recoverable after you delete and recreate it."
- "Recoverable" means more than the VM object coming back: the data must too, which is why the root and data DataVolumes are standalone and the guest setup is a script in git.
- **How to learn this:**
  - **Anchor:** The gate proves the VM, its disks and its Services rebuild from git.
  - **Inspect or break:** Delete the VM object and re-apply; confirm the app's count continues.
  - **Recall:** Say each gate requirement and the file behind it.
  - **Log and link:** Log remaining gaps in `notes/mistakes.md`. Week 27 builds on this.

### Do
1. Check that `apps/vms/` holds everything: sizing, rocky1 (DataVolumes, VM, Services, Ingress), netpol, notes app. Run `kubectl diff -k apps/vms` and resolve any difference between the cluster and git.
2. Delete rocky1's VM object, Services and Ingress (keep the DataVolumes), then `kubectl apply -k apps/vms`. Prove the gate: the VM boots from the imported root disk with the data disk attached, a normal pod reaches `rocky1-ssh` and `rocky1-db` by name, and the `notes` app's count continues.
3. Tick the gate checklist on the phase 6 page. Write `notes/phase-06.md`: what you built, the recovery procedure, and what you'd do differently with real VMs.
4. Shut down `mig1` on lab-kubeadm (`virtctl -n vms stop mig1`) to free memory, but keep its manifest; week 28 brings lab-kubeadm under GitOps.
5. Merge and tag:
   ```bash
   git add . && git commit -m "notes: phase 6 gate passed" && git push -u origin phase-06/week-26-vm-operations
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   git tag -a phase-06-complete -m "Phase 6: VM beside a pod gate passed" && git push origin phase-06-complete
   ```

**Break/fix.** Delete rocky1's VM, Services and Ingress and re-apply; compare with the gate list.

:::details Break/fix answer (try it first)
Anything missing after the re-apply was never committed. Commit it, repeat, and check the app's count continues.
:::

### Check yourself
- Could you recover rocky1 and its data from the repo and the NFS server if the VM object were deleted?
- What's still manual in your VM setup, and where will GitOps help?
- Is `phase-06-complete` on `origin`?

Docs: kvdisks kvsvc lm
