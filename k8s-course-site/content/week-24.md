---
week: 24
phase: 6
title: VM storage
short: Storage
cluster: lab-k3s
branch: phase-06/week-24-vm-storage
summary: Install CDI, import a Rocky Linux cloud image into a PVC with a DataVolume, boot a VM from it, and add a second data disk. Take a VM snapshot, clone a VM, and note what happens to the disks when you delete a VM.
lede: You give VMs disks that outlive a reboot. CDI imports the Rocky Linux 10 cloud image into a PVC on your NFS storage, a VM boots from it with a second data disk, and you snapshot, restore and clone it. Then you delete VMs in different ways and record exactly which disks survive.
links: cdi kvdisks kvsnap kvclone
---
VM disks this week live on the `nfs-csi` StorageClass from week 6 (NFS export `/srv/nfs/k3s` on the Rocky host). It supports ReadWriteMany and expansion, and the `virt_use_nfs` SELinux boolean you set then is exactly what QEMU needs to use disks on NFS. The Rocky Linux 10 image is the same GenericCloud image you used for lab-kubeadm's VMs.

### What you'll have by Sunday
- CDI installed from pinned manifests in `clusters/lab-k3s/cdi/`.
- `apps/vms/rocky1/`: a VM with an imported Rocky Linux 10 root disk and a data disk, both on `nfs-csi`.
- Volume snapshots working on `nfs-csi`, and a table in `notes/week-24.md` of what each kind of deletion keeps.

## Day 1: Install CDI and import an image
Goal: Install the Containerized Data Importer and import the Rocky Linux 10 cloud image into a PVC with a DataVolume.

### Learn (25 min)
- CDI fills PVCs with disk images. Its main object is the `DataVolume` (`cdi.kubevirt.io/v1beta1`): a PVC plus a source to fill it from (an HTTP URL, a container registry, another PVC, an upload, or blank). CDI creates the PVC and runs an importer pod that downloads, converts qcow2 to raw, and writes the image into the volume.
- A DataVolume's `storage` section is the preferred way to ask for space: CDI fills in access mode and volume mode from the StorageClass's StorageProfile, and adds room for filesystem overhead. `pvc` gives you exact control instead.
- CDI is installed like KubeVirt: an operator manifest, then a `CDI` custom resource. Pin both in git.
- An imported disk must be at least the image's virtual size. The Rocky GenericCloud image is a 10 GiB virtual disk, so ask for a bit more.
- **How to learn this:**
  - **Anchor:** CDI imports an image into a PVC through a DataVolume; the importer pod does the work.
  - **Inspect or break:** `kubectl get dv,pvc,pod` and importer pod logs.
  - **Recall:** Say what a DataVolume creates.
  - **Log and link:** Log import failures in `notes/mistakes.md`. Day 2 boots from it.
- **Tutorial (optional):** [Experiment with CDI](https://kubevirt.io/labs/kubernetes/lab2). Go to: Install the CDI, then Use CDI to Import a Disk Image. Why: is the project's own DataVolume import walkthrough, with a different image to compare with yours. About 20 min.

### Do
1. Start the branch and pin CDI's manifests in the repo:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-06/week-24-vm-storage
   TAG=$(curl -s -w '%{redirect_url}' -o /dev/null https://github.com/kubevirt/containerized-data-importer/releases/latest)
   CDI_VERSION=${TAG##*/}; echo $CDI_VERSION
   mkdir -p clusters/lab-k3s/cdi && cd clusters/lab-k3s/cdi
   curl -LO https://github.com/kubevirt/containerized-data-importer/releases/download/$CDI_VERSION/cdi-operator.yaml
   curl -LO https://github.com/kubevirt/containerized-data-importer/releases/download/$CDI_VERSION/cdi-cr.yaml
   echo $CDI_VERSION > VERSION
   ```
   Check CDI's release notes for compatibility with your KubeVirt version.
2. Install and wait:
   ```bash
   kubectl apply --server-side -f cdi-operator.yaml
   kubectl -n cdi rollout status deploy/cdi-operator
   kubectl apply --server-side -f cdi-cr.yaml
   kubectl wait cdi cdi --for condition=Available --timeout=10m
   kubectl -n cdi get pods
   kubectl get storageprofile nfs-csi -o yaml | grep -A6 'status:'
   ```
3. Write `apps/vms/rocky1/root-dv.yaml`: a DataVolume `rocky1-root` in `vms` importing the Rocky 10 GenericCloud qcow2 over HTTP into 12Gi of `nfs-csi`, ReadWriteMany.
4. Apply it and watch the import:
   ```bash
   kubectl apply -f apps/vms/rocky1/root-dv.yaml
   kubectl -n vms get dv rocky1-root -w              # ImportScheduled, ImportInProgress with %, Succeeded
   kubectl -n vms logs -f -l app=containerized-data-importer
   kubectl -n vms get pvc rocky1-root
   sudo ls -lh /srv/nfs/k3s/*/
   ```
5. Break it on purpose: create a DataVolume `bad-url` with a URL that returns 404. Read its status and the importer's logs, see how it retries, then delete it.
6. Commit: `git add . && git commit -m "feat: cdi and rocky 10 root datavolume"`.

:::details Stuck? Reference solution (write yours first)
```yaml apps/vms/rocky1/root-dv.yaml
apiVersion: cdi.kubevirt.io/v1beta1
kind: DataVolume
metadata:
  name: rocky1-root
  namespace: vms
spec:
  source:
    http:
      url: https://dl.rockylinux.org/pub/rocky/10/images/x86_64/Rocky-10-GenericCloud-Base.latest.x86_64.qcow2
  storage:
    storageClassName: nfs-csi
    accessModes:
      - ReadWriteMany
    resources:
      requests:
        storage: 12Gi
```
:::

### Check yourself
- What does CDI do with a qcow2 image on its way into the PVC?
- Why should the DataVolume be larger than the image's virtual size?
- What's the difference between a DataVolume's `storage` and `pvc` sections?

Docs: cdi cdiapi rockyimg

## Day 2: Boot from the imported disk and add a data disk
Goal: Boot a Rocky Linux 10 VM from the imported PVC, add a blank data disk, and use it from inside the guest.

### Learn (20 min)
- A VM uses a DataVolume through a `dataVolume` volume (or a PVC through `persistentVolumeClaim`). Unlike a container disk, writes go to the PVC and survive restarts.
- `dataVolumeTemplates` in the VM spec creates DataVolumes that belong to the VM. That's convenient, and it ties the disk's lifetime to the VM: Day 5 tests what that means.
- A blank DataVolume (`source: blank: {}`) gives an empty disk. Setting a `serial` on the disk lets you find it in the guest at `/dev/disk/by-id/virtio-<serial>` rather than guessing `/dev/vdb`.
- Rocky Linux 10 needs an x86-64-v3 CPU. KubeVirt's default CPU model usually passes your host's features through; if the guest fails early with a CPU-level error, set `cpu.model: host-passthrough`.
- **How to learn this:**
  - **Anchor:** A DataVolume's PVC becomes the VM's root disk; extra blank DataVolumes become data disks.
  - **Inspect or break:** `lsblk` in the guest and `kubectl get dv`.
  - **Recall:** Explain how a disk goes from PVC to `/dev/vdb`.
  - **Log and link:** Log mount mistakes in `notes/mistakes.md`. Day 3 snapshots.

### Do
1. Write `apps/vms/rocky1/vm.yaml`: VM `rocky1` with `runStrategy: Always`, 2 cores, 2 GiB, a `root` disk from the `rocky1-root` DataVolume, a `data` disk from a `dataVolumeTemplates` entry `rocky1-data` (blank, 5Gi, `nfs-csi`) with serial `data1`, and the cloud-init disk with your `lab` user from last week (Rocky's default user is `rocky`).
2. Apply it and log in:
   ```bash
   kubectl apply -f apps/vms/rocky1/vm.yaml
   kubectl -n vms get dv,pvc
   kubectl -n vms wait vmi rocky1 --for condition=Ready --timeout=10m
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'cat /etc/os-release | head -2; lsblk; ls -l /dev/disk/by-id/'
   ```
3. Format and mount the data disk inside the guest, persistently:
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519
   # then, inside the guest:
   sudo mkfs.xfs /dev/disk/by-id/virtio-data1
   sudo mkdir -p /data
   echo '/dev/disk/by-id/virtio-data1 /data xfs defaults,nofail 0 0' | sudo tee -a /etc/fstab
   sudo mount -a && df -h /data
   echo "written $(date)" | sudo tee /data/proof.txt
   ```
   Doing this with cloud-init `disk_setup`, `fs_setup` and `mounts` instead is a good extension.
4. Restart the VM (`virtctl -n vms restart rocky1`) and confirm `/data/proof.txt` and a file in your home directory are both still there.
5. Break it on purpose: try to grow the data disk by editing `rocky1-data`'s PVC request to 8Gi (`kubectl -n vms patch pvc rocky1-data ...`). Watch the PVC conditions and check the size inside the guest. Note what needed a restart, what didn't, and whether the filesystem needed `xfs_growfs`. Check the KubeVirt docs for whether your version expands disks of running VMs.
6. Commit: `git add . && git commit -m "feat: rocky1 vm with imported root and data disk"`.

:::details Stuck? Reference solution (write yours first)
```yaml apps/vms/rocky1/vm.yaml
apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata:
  name: rocky1
  namespace: vms
  labels:
    app: rocky1
spec:
  runStrategy: Always
  dataVolumeTemplates:
    - metadata:
        name: rocky1-data
      spec:
        source:
          blank: {}
        storage:
          storageClassName: nfs-csi
          accessModes: [ReadWriteMany]
          resources:
            requests:
              storage: 5Gi
  template:
    metadata:
      labels:
        app: rocky1
    spec:
      domain:
        cpu:
          cores: 2
        memory:
          guest: 2Gi
        devices:
          disks:
            - name: root
              disk: {bus: virtio}
              bootOrder: 1
            - name: data
              disk: {bus: virtio}
              serial: data1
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
            name: rocky1-root
        - name: data
          dataVolume:
            name: rocky1-data
        - name: cloudinit
          cloudInitNoCloud:
            userData: |
              #cloud-config
              hostname: rocky1
              users:
                - default
                - name: lab
                  sudo: ALL=(ALL) NOPASSWD:ALL
                  shell: /bin/bash
                  ssh_authorized_keys:
                    - ssh-ed25519 AAAA...your-public-key... you@rocky
              packages:
                - qemu-guest-agent
              runcmd:
                - [systemctl, enable, --now, qemu-guest-agent]
```
:::

### Check yourself
- Why does `/data/proof.txt` survive a restart when last week's files didn't?
- Why use a disk `serial` rather than `/dev/vdb` in `/etc/fstab`?
- Which of rocky1's two DataVolumes belongs to the VM, and how can you tell (`ownerReferences`)?

Docs: kvdisks cdiapi expand

## Day 3: Snapshot and restore a VM
Goal: Enable volume snapshots on `nfs-csi`, snapshot rocky1, damage it, and restore it.

### Learn (25 min)
- A `VirtualMachineSnapshot` (`snapshot.kubevirt.io/v1beta1`) captures the VM's definition and a CSI `VolumeSnapshot` of each of its persistent disks. `VirtualMachineRestore` puts a stopped VM back to that point.
- It needs three things: KubeVirt's `Snapshot` feature gate (on since week 22), the cluster's volume snapshot CRDs and snapshot controller, and a CSI driver that supports snapshots with a `VolumeSnapshotClass` whose `driver` matches the StorageClass's provisioner.
- The NFS CSI driver implements snapshots by archiving the volume's directory on the server, and its Helm chart can deploy the snapshot controller (`externalSnapshotter.enabled=true`). That works for a lab, but it's a copy, so it's slow for big disks. Check the driver's README for your version.
- With the guest agent running, KubeVirt freezes the guest's filesystems during an online snapshot, so the snapshot is consistent. The snapshot's `indications` say whether that happened.
- **How to learn this:**
  - **Anchor:** Snapshots use CSI VolumeSnapshots, so the storage class must support them.
  - **Inspect or break:** `kubectl get vmsnapshot,vmrestore,volumesnapshot`.
  - **Recall:** Describe snapshot then restore steps.
  - **Log and link:** Log CSI errors in `notes/mistakes.md`. Day 4 clones.
- **Tutorial (optional):** [Snapshot Restore API - KubeVirt user guide](https://kubevirt.io/user-guide/storage/snapshot_restore_api/). Go to: Snapshot a VirtualMachine. Why: covers snapshot and restore objects, including the restore policy options this day doesn't use. About 15 min.

### Do
1. Check what's already in the cluster, then enable the snapshot controller through the NFS driver's chart:
   ```bash
   kubectl get crd | grep snapshot.storage.k8s.io
   helm -n kube-system upgrade csi-driver-nfs csi-driver-nfs/csi-driver-nfs --reuse-values --set externalSnapshotter.enabled=true
   kubectl get crd | grep snapshot.storage.k8s.io
   kubectl -n kube-system get deploy | grep snapshot
   ```
   If the CRDs are still missing, install them from the `kubernetes-csi/external-snapshotter` repository at a release tag (the `client/config/crd` folder) and save the manifests under `clusters/lab-k3s/storage/`.
2. Write `clusters/lab-k3s/storage/volumesnapshotclass.yaml` for driver `nfs.csi.k8s.io` with `deletionPolicy: Delete`, and apply it.
3. Snapshot the running VM and wait for it:
   ```bash
   kubectl apply -f - <<'EOF'
   apiVersion: snapshot.kubevirt.io/v1beta1
   kind: VirtualMachineSnapshot
   metadata:
     name: rocky1-before
     namespace: vms
   spec:
     source:
       apiGroup: kubevirt.io
       kind: VirtualMachine
       name: rocky1
   EOF
   kubectl -n vms wait vmsnapshot rocky1-before --for condition=Ready --timeout=15m
   kubectl -n vms get vmsnapshot rocky1-before -o jsonpath='{.status.indications}{"\n"}{.status.snapshotVolumes}{"\n"}'
   kubectl -n vms get volumesnapshot
   ```
4. Damage the VM: delete `/data/proof.txt` and, as root, `rm -rf /etc/yum.repos.d`. Then stop it and restore:
   ```bash
   virtctl -n vms stop rocky1
   kubectl -n vms wait vmi rocky1 --for=delete --timeout=5m
   kubectl apply -f - <<'EOF'
   apiVersion: snapshot.kubevirt.io/v1beta1
   kind: VirtualMachineRestore
   metadata:
     name: rocky1-restore-1
     namespace: vms
   spec:
     target:
       apiGroup: kubevirt.io
       kind: VirtualMachine
       name: rocky1
     virtualMachineSnapshotName: rocky1-before
   EOF
   kubectl -n vms get vmrestore rocky1-restore-1 -w
   virtctl -n vms start rocky1
   ```
5. Log in and confirm both files are back. Look at `kubectl -n vms get pvc`: note the names of the restored volumes and whether the VM now points at new PVCs.
6. Break it on purpose: stop the guest agent inside the VM, take another snapshot, and compare its `indications` with the first one. Commit the snapshot class: `git add . && git commit -m "feat: volume snapshots on nfs-csi"`.

:::details Stuck? Reference solution (write yours first)
```yaml clusters/lab-k3s/storage/volumesnapshotclass.yaml
apiVersion: snapshot.storage.k8s.io/v1
kind: VolumeSnapshotClass
metadata:
  name: csi-nfs-snapclass
driver: nfs.csi.k8s.io
deletionPolicy: Delete
```
:::

### Check yourself
- What three things must be in place before a VirtualMachineSnapshot can include disk data?
- Why must the VM be stopped before a restore?
- What did the snapshot's `indications` say with and without the guest agent?

Docs: kvsnap volsnap csinfs

## Day 4: Clone a VM
Goal: Clone rocky1 into a new VM with the clone API, and clone a disk directly with a DataVolume, and know when to use each.

### Learn (20 min)
- `VirtualMachineClone` (`clone.kubevirt.io/v1beta1`) copies a whole VM: definition and disks, using snapshot and restore underneath, so it needs the same prerequisites as Day 3. It can strip or change identity such as MAC addresses and the SMBIOS serial, and filter labels and annotations. The API is beta and may change.
- A DataVolume with a `pvc` source clones a single disk into a new PVC. CDI uses the fastest method the storage supports (a CSI clone or snapshot if available, otherwise a copy through pods).
- A clone is a copy of a running system: the same hostname, SSH host keys and machine ID unless you change them. Cloud-init only runs first-boot steps again if it sees a new instance ID.
- **How to learn this:**
  - **Anchor:** Clone API clones a VM; a DataVolume source clones one disk; both need the target at least as large.
  - **Inspect or break:** `kubectl get vmclone,dv` and clone pod logs.
  - **Recall:** Say when to use each clone method.
  - **Log and link:** Log size errors in `notes/mistakes.md`. Day 5 studies deletion.
- **Tutorial (optional):** [Clone API - KubeVirt user guide](https://kubevirt.io/user-guide/storage/clone_api/). Go to: Creating a VirtualMachineClone object. Why: shows the clone object's fields and the volume name policy. About 10 min.

### Do
1. Clone the whole VM:
   ```bash
   kubectl apply -f - <<'EOF'
   apiVersion: clone.kubevirt.io/v1beta1
   kind: VirtualMachineClone
   metadata:
     name: rocky1-to-rocky2
     namespace: vms
   spec:
     source:
       apiGroup: kubevirt.io
       kind: VirtualMachine
       name: rocky1
     target:
       apiGroup: kubevirt.io
       kind: VirtualMachine
       name: rocky2
   EOF
   kubectl -n vms get vmclone rocky1-to-rocky2 -w
   kubectl -n vms get vm,dv,pvc
   ```
2. Start rocky2 if it isn't running, log in, and check its hostname, `/etc/machine-id`, `/data/proof.txt` and its MAC address compared with rocky1. Write what's identical in `notes/week-24.md`.
3. Clone only the root disk with a DataVolume, from a stopped VM:
   ```yaml /tmp/clone-dv.yaml
   apiVersion: cdi.kubevirt.io/v1beta1
   kind: DataVolume
   metadata:
     name: rocky-golden
     namespace: vms
   spec:
     source:
       pvc:
         namespace: vms
         name: rocky1-root
     storage:
       storageClassName: nfs-csi
       resources:
         requests:
           storage: 12Gi
   ```
   ```bash
   virtctl -n vms stop rocky1
   kubectl apply -f /tmp/clone-dv.yaml && kubectl -n vms get dv rocky-golden -w
   virtctl -n vms start rocky1
   ```
   Use the name of rocky1's current root PVC if the restore changed it.
4. Break it on purpose: clone the root disk into a DataVolume asking for 5Gi. Read the error about the target being smaller than the source, then delete it.
5. Delete rocky2 (`kubectl -n vms delete vm rocky2`) and its clone object; keep `rocky-golden` for Day 5.
6. Commit your notes: `git add notes && git commit -m "notes: vm and disk clones"`.

**Break/fix.** Step 4 above: clone a disk into a smaller DataVolume.

:::details Break/fix answer (try it first)
The request is rejected or the clone fails because the target must be at least as large as the source. Ask for the same size or more.
:::

### Check yourself
- When would you clone a whole VM, and when only a disk?
- What stays identical between a VM and its clone unless you change it?
- What does the clone API rely on underneath?

Docs: kvclone cdi kvsnap

## Day 5: What happens to disks when you delete a VM
Goal: Delete VMs in different ways and record exactly which disks, PVCs and NFS directories survive.

### Learn (20 min)
- Ownership decides. A DataVolume created from the VM's `dataVolumeTemplates` has the VM as its owner, so it's garbage-collected with the VM, and so is its PVC. A DataVolume or PVC you created separately stays.
- `kubectl delete --cascade=orphan` deletes an object but leaves its dependents behind, which is how you delete a VM and keep its templated disks.
- When a PVC goes, the StorageClass's `reclaimPolicy` decides what happens to the volume: `nfs-csi` uses `Delete`, so the driver removes the directory on the NFS server. `Retain` would keep it.
- Container disks keep nothing, and VM snapshots are separate objects: check what your version does with them when the VM goes.
- **How to learn this:**
  - **Anchor:** Templated DataVolumes die with the VM; standalone ones survive.
  - **Inspect or break:** `kubectl get dv,pvc,pv` and `ls` on the NFS server after each delete.
  - **Recall:** Fill your survival table from memory.
  - **Log and link:** Log leftovers in `notes/mistakes.md`. Day 6 uses this for recovery.

### Do
1. Make a test VM `deltest` from `rocky-golden` with a standalone root DataVolume cloned from it, plus a templated 1Gi blank data disk. Start it once, then stop it.
2. Record the starting state:
   ```bash
   kubectl -n vms get vm,vmi,dv,pvc,vmsnapshot
   kubectl get pv | grep vms/
   sudo ls /srv/nfs/k3s/
   ```
3. Delete normally: `kubectl -n vms delete vm deltest`. Record which DataVolumes, PVCs, PVs and NFS directories remain.
4. Recreate it, then delete with `--cascade=orphan`. Record the difference. Clean up the leftovers by hand.
5. Snapshot `deltest` before deleting it once more, and record whether the VirtualMachineSnapshot and its VolumeSnapshots survive the VM. Restore isn't possible without the VM object, so note how you'd get the VM back (recreate from git, then restore).
6. Write the results as a table in `notes/week-24.md` (rows: container disk, templated DV, standalone DV, standalone PVC, snapshot; columns: normal delete, orphan delete), then commit.

**Break/fix.** Delete a VM normally and again with `--cascade=orphan`, and compare survivors.

:::details Break/fix answer (try it first)
Templated DataVolumes are owned by the VM and are deleted with it; standalone DataVolumes survive. With `--cascade=orphan`, dependents survive in both cases. Record this in your table.
:::

### Check yourself
- Which of rocky1's disks would you lose if you deleted the VM with a normal delete?
- How would you make a templated disk survive deleting its VM?
- What does the `nfs-csi` reclaim policy do to the data when a PVC is deleted?

Docs: kvdisks gc pv

## Day 6 (weekend): Storage from git, and recovery
Goal: Restructure rocky1 so its data survives deletion, and prove it by deleting and recreating the VM from git. Allow about 3 hours.

### Learn (10 min)
- The gate says the VM must be "recoverable after you delete and recreate it". Make that true by design: keep important disks as standalone DataVolumes (or PVCs with `Retain`), so deleting the VM object doesn't take the data with it.
- A DataVolume that already succeeded is not imported again when you re-apply it, so the same manifest is safe to apply repeatedly.
- **How to learn this:**
  - **Anchor:** Standalone data disks make recovery a re-apply.
  - **Inspect or break:** Delete the VM and re-apply; check `/data`.
  - **Recall:** Say which disks survive and why.
  - **Log and link:** Log recovery gaps in `notes/mistakes.md`. Week 25 does networking.

### Do
1. Change `apps/vms/rocky1/` so the data disk is a standalone DataVolume (`data-dv.yaml`), not a template. Migrate the data: snapshot or clone the old templated disk into the new DataVolume, or recreate and copy `/data` with `virtctl scp`.
2. Add a `kustomization.yaml` listing `root-dv.yaml`, `data-dv.yaml` and `vm.yaml`, and the snapshot class under `clusters/lab-k3s/storage/`.
3. Prove recovery: write a new file to `/data`, delete the VM (`kubectl -n vms delete vm rocky1`), check the DataVolumes are still there, and `kubectl apply -k apps/vms/rocky1`. Log in and find the file.
4. Clean up: delete leftovers from the week (rocky2's disks, `rocky-golden` if you don't want it, old snapshots).
5. Write `notes/week-24.md`, then commit, push, open a pull request and merge:
   ```bash
   git add . && git commit -m "notes: week 24 vm storage" && git push -u origin phase-06/week-24-vm-storage
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

**Break/fix.** Delete the VM and re-apply; the data disk must still contain your file.

:::details Break/fix answer (try it first)
If the file is gone, the data disk was a templated DataVolume and went with the VM. Make it standalone.
:::

### Check yourself
- Does deleting rocky1 still lose any data? Which part of the gate does that cover?
- Why is re-applying a finished DataVolume safe?
- What would you need to back up outside the cluster to survive losing the NFS server?

Docs: cdi kvdisks kvsnap
