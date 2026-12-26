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
Last week's VMs forgot everything at every restart, because their disks came from container images. This week you give VMs **real disks that keep their data**: PVCs on the `nfs-csi` StorageClass from week 6 (NFS export `/srv/nfs/k3s` on the Rocky host). A new tool, CDI, fills those PVCs with an operating system image; then you boot from them, add a data disk, snapshot, restore, clone, and finally find out exactly which disks survive when you delete a VM.

Two things from week 6 matter now. `nfs-csi` supports ReadWriteMany, and the `virt_use_nfs` SELinux boolean you set then is exactly what QEMU needs to use disk files on NFS. Whether it can *expand* volumes depends on the driver version: week 6 Day 4 tested that, so look at what you wrote in `notes/week-06.md`. The Rocky Linux 10 image is the same GenericCloud image you used for lab-kubeadm's VMs.

Each day has the usual shape: **Learn** (plain-English teaching, read it first), **Do** (steps, each with what you should see), **Check yourself** (answers hidden until you click). If a day needs a page on another website, a box at the top of the day says so in bold.

### What you'll have by Sunday
- CDI installed from pinned manifests in `clusters/lab-k3s/cdi/`.
- `apps/vms/rocky1/`: a VM with an imported Rocky Linux 10 root disk and a data disk, both on `nfs-csi`.
- Volume snapshots working on `nfs-csi`, and a table in `notes/week-24.md` of what each kind of deletion keeps.

### This week's git habit
- Work on the branch `phase-06/week-24-vm-storage`, created on Day 1; the weekend merges it.
- CDI's manifests go in `clusters/lab-k3s/cdi/`, snapshot plumbing in `clusters/lab-k3s/storage/`, VMs and their disks in `apps/vms/<name>/`.
- Every day ends with a commit.

## Day 1: Install CDI and import an image
Goal: Install the Containerized Data Importer and import the Rocky Linux 10 cloud image into a PVC with a DataVolume.

:::note
**Outside reading needed today: none.** One optional check: CDI and KubeVirt are released separately. Current CDI releases work with current KubeVirt releases, but if `kubectl wait` in step 2 never succeeds, glance at the release notes on CDI's GitHub releases page for a compatibility note.
:::

### Learn (25 min)

#### The problem: an empty disk can't boot
A PVC is an empty box of storage. A VM needs a disk with an operating system already on it. Rocky Linux publishes that as a file, a **qcow2 image** on a web server. Something has to download the file, turn it into the format KubeVirt boots from, and write it into the PVC. Doing that by hand (a pod, `curl`, `qemu-img convert`, a mount) is tedious and easy to get wrong. That's the job of **CDI**, the Containerized Data Importer, KubeVirt's sister project.

#### The analogy: a removals company
You order a removals company to "move the contents of this house (the image URL) into a new flat (a PVC) of this size". They rent the flat, send a van (the **importer pod**), pack, carry, unpack, and hand you the keys when it's done. You never touch a box. Where it breaks down: a real removals firm doesn't convert your furniture into a different format on the way; CDI does (qcow2 to raw).

#### The DataVolume: "a PVC, plus where to fill it from"
CDI's main object is the **DataVolume** (`cdi.kubevirt.io/v1beta1`). You write one; CDI creates a PVC of the same name and fills it from the source.

```yaml apps/vms/rocky1/root-dv.yaml (annotated)
apiVersion: cdi.kubevirt.io/v1beta1
kind: DataVolume
metadata:
  name: rocky1-root             # CDI makes a PVC with this same name
  namespace: vms
spec:
  source:                       # where the contents come from
    http:
      url: https://dl.rockylinux.org/pub/rocky/10/images/x86_64/Rocky-10-GenericCloud-Base.latest.x86_64.qcow2
  storage:                      # what to put it in (CDI turns this into the PVC)
    storageClassName: nfs-csi
    accessModes:
      - ReadWriteMany           # RWX: needed for live migration in week 26
    resources:
      requests:
        storage: 12Gi           # bigger than the image's 10 GiB virtual size
```

Other sources you'll meet: `blank: {}` (an empty disk, Day 2), `pvc` (copy another PVC, Day 4), `registry` (an image from a container registry) and `upload` (from your laptop with `virtctl image-upload`).

#### What happens, step by step
```text
you: kubectl apply DataVolume rocky1-root
CDI controller:  creates PVC rocky1-root (Pending while it fills)
                 starts importer pod in vms ──► downloads qcow2 over HTTPS
                                                ──► converts qcow2 → raw
                                                ──► writes disk.img into the volume
                 DataVolume phase: ImportScheduled → ImportInProgress (with %) → Succeeded
                 PVC rocky1-root becomes Bound, importer pod is deleted
```

On NFS (a *filesystem* volume) the result is a single file, `disk.img`, in the volume's folder on the server. Newer CDI versions do the import into a temporary "prime" PVC and then hand the finished volume over to yours, so you may see an extra `prime-…` PVC and an importer pod called `importer-prime-…` for a while. Same idea, more careful bookkeeping.

#### Three size facts
- **Virtual size** is how big the disk looks to the guest (Rocky GenericCloud: 10 GiB). **File size** is what the qcow2 download weighs (well under 1 GiB, because empty space isn't stored). The PVC must hold the *virtual* size.
- With `storage:` (rather than `pvc:`), CDI also adds room for **filesystem overhead** (a few percent by default) and fills in missing access and volume modes from the StorageClass's **StorageProfile**, CDI's notes about what each StorageClass can do.
- `disk.img` is **sparse**: `ls -lh` shows its full size (10 GiB or more), but `du -h` shows only the space really used.

#### Words you just met
| Word | Plain meaning |
|---|---|
| CDI | Containerized Data Importer: fills PVCs with disk images |
| DataVolume (DV) | A PVC plus a source to fill it from; CDI does the filling |
| Importer pod | The short-lived pod that downloads and converts the image |
| qcow2 / raw | A compact image format / a plain byte-for-byte disk image |
| Virtual size | How big the disk looks to the guest |
| StorageProfile | CDI's record of a StorageClass's access modes and volume mode |
| Sparse file | A file whose empty parts take no real disk space |

### Do
1. **Start the branch and pin CDI's manifests in the repo**, the same way you pinned KubeVirt in week 22:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-06/week-24-vm-storage
   kubectl config use-context lab-k3s
   TAG=$(curl -s -w '%{redirect_url}' -o /dev/null https://github.com/kubevirt/containerized-data-importer/releases/latest)
   CDI_VERSION=${TAG##*/}; echo $CDI_VERSION
   mkdir -p clusters/lab-k3s/cdi && cd clusters/lab-k3s/cdi
   curl -LO https://github.com/kubevirt/containerized-data-importer/releases/download/$CDI_VERSION/cdi-operator.yaml
   curl -LO https://github.com/kubevirt/containerized-data-importer/releases/download/$CDI_VERSION/cdi-cr.yaml
   echo $CDI_VERSION > VERSION
   ls -l
   ```
   `releases/latest` redirects to the newest release's page; `${TAG##*/}` keeps only the part after the last `/`, the version. You should see something like `v1.6x.y` and two files, the operator one a few hundred KB. If `CDI_VERSION` is empty or a file is a few bytes ("Not Found"), the redirect trick failed: open the releases page in a browser, copy the version, and set `CDI_VERSION` by hand.

2. **Install and wait.** Operator first, then the `CDI` resource that tells it to install everything:
   ```bash
   kubectl apply --server-side -f cdi-operator.yaml
   kubectl -n cdi rollout status deploy/cdi-operator
   kubectl apply --server-side -f cdi-cr.yaml
   kubectl wait cdi cdi --for condition=Available --timeout=10m
   kubectl -n cdi get pods
   cd ~/k8s-lab
   ```
   You should see, after a few minutes, `cdi.cdi.kubevirt.io/cdi condition met` and four `Running` pods: `cdi-operator-…`, `cdi-apiserver-…`, `cdi-deployment-…` and `cdi-uploadproxy-…`.

3. **Read what CDI thinks of `nfs-csi`:**
   ```bash
   kubectl get storageprofile
   kubectl get storageprofile nfs-csi -o jsonpath='{.status.claimPropertySets}{"\n"}'
   ```
   You should see one StorageProfile per StorageClass, and for `nfs-csi` something like `[{"accessModes":["ReadWriteMany"],"volumeMode":"Filesystem"}]`: CDI knows the NFS driver. If it prints nothing, CDI doesn't know this provisioner, and a DataVolume must state `accessModes` itself, which the annotated one does anyway.

4. **Write and apply the DataVolume.** Make the folder with `mkdir -p apps/vms/rocky1`, type `apps/vms/rocky1/root-dv.yaml` from the annotated version, then:
   ```bash
   kubectl apply -f apps/vms/rocky1/root-dv.yaml
   kubectl -n vms get dv rocky1-root -w
   ```
   You should see the phase move through `ImportScheduled` and `ImportInProgress` with a PROGRESS column counting up (`12.50%`, `47.80%`…) to `Succeeded 100.0%`. On a home connection it takes a few minutes. Press Ctrl+C when it's done. While it runs, in another terminal, watch the van at work:
   ```bash
   kubectl -n vms get pods,pvc
   kubectl -n vms logs -f -l app=containerized-data-importer
   ```
   You see an `importer-…` pod, and log lines about the source, the image's virtual size, and progress. The log stream ends when the pod finishes and is deleted.

5. **Look at the result, from Kubernetes and from the NFS server:**
   ```bash
   kubectl -n vms get pvc rocky1-root
   PV=$(kubectl -n vms get pvc rocky1-root -o jsonpath='{.spec.volumeName}'); echo $PV
   sudo ls -lh /srv/nfs/k3s/$PV/
   sudo du -h /srv/nfs/k3s/$PV/disk.img
   ```
   You should see the PVC `Bound` with a capacity of about 12–13Gi (CDI added the overhead), a folder named after the PV containing `disk.img` at about `10G` to `12G` in `ls` (CDI usually grows the image to fill most of the volume), and `du` showing perhaps `1.5G`: the sparse file from Learn. If the folder name doesn't match, `sudo ls /srv/nfs/k3s/` and look for the newest one.

6. **Break it on purpose: a URL that doesn't exist.**
   ```bash
   sed -e 's/name: rocky1-root/name: bad-url/' -e 's/Base.latest/Base.nope/' apps/vms/rocky1/root-dv.yaml | kubectl apply -f -
   sleep 60
   kubectl -n vms get dv bad-url
   kubectl -n vms get dv bad-url -o jsonpath='{range .status.conditions[*]}{.type}={.status} {.message}{"\n"}{end}'
   kubectl -n vms get pods | grep importer
   ```
   You should see the DV stuck in `ImportInProgress` (or `Pending`) with a RESTARTS count above 0, a condition message like `Unable to connect to http data source: expected status code 200, got 404. Status: 404 Not Found`, and the importer pod in `Error` or `CrashLoopBackOff`. CDI keeps retrying, with longer waits each time, in case the server comes back. It never gives up on its own, so you must notice and delete it. Read the message, then clean up (this deletes its PVC too):

   ```bash
   kubectl -n vms delete dv bad-url
   ```

   If instead the importer fails with `Permission denied` writing to a scratch or local-path volume, that's SELinux: `sudo ausearch -m avc -ts recent | tail` shows the denial, and the fix is the `chcon -R -t container_file_t <folder>` you used in week 6 Day 2, on the folder named in the error.

7. **Commit:**
   ```bash
   git add clusters/lab-k3s/cdi apps/vms/rocky1 && git commit -m "feat: cdi and rocky 10 root datavolume"
   ```

### Check yourself
:::details What does CDI do with a qcow2 image on its way into the PVC?
The importer pod downloads it, converts it from qcow2 to raw, and writes it as `disk.img` into the volume (on a filesystem volume such as NFS). The DataVolume reports progress and ends `Succeeded`.
:::

:::details Why should the DataVolume be larger than the image's virtual size?
The PVC must hold the whole disk as the guest sees it (10 GiB for Rocky GenericCloud), not just the small download, plus a little filesystem overhead. Too small and the import fails.
:::

:::details What's the difference between a DataVolume's `storage` and `pvc` sections?
`storage` lets CDI fill in access mode and volume mode from the StorageProfile and add room for filesystem overhead. `pvc` is passed through as an exact PVC spec, so you must get everything right yourself.
:::

:::details A DataVolume has been "ImportInProgress" for an hour with restarts. Where do you look?
At the DV's conditions (`-o jsonpath` on `.status.conditions`) and the importer pod's logs. A bad URL or a network problem shows there as a connection or status-code error; CDI retries forever.
:::

Docs: cdi cdiapi rockyimg

## Day 2: Boot from the imported disk and add a data disk
Goal: Boot a Rocky Linux 10 VM from the imported PVC, add a blank data disk, and use it from inside the guest.

:::note
**Outside reading needed today: none.** Everything is on this page.
:::

### Learn (25 min)

#### From cartridge to hard drive
Last week's VM had a `containerDisk` volume: a cartridge that resets every time you turn the console off. Today the `root` slot gets a **persistent** volume instead: the `rocky1-root` PVC you filled yesterday. Writes go into `disk.img` on the NFS server and are still there next boot, next week, after a restart, after the pod moves. The disk *slot* side of the manifest doesn't change at all; only the *volume* side does:

```yaml Volumes: last week versus today
# week 23: resets every boot
- name: root
  containerDisk:
    image: quay.io/containerdisks/fedora:latest
# today: keeps its data
- name: root
  dataVolume:
    name: rocky1-root     # the DataVolume (and PVC) from Day 1
```

(`persistentVolumeClaim: {claimName: ...}` also works for any PVC. `dataVolume` is the same thing, but it also waits for CDI to finish filling the disk before starting the VM.)

#### A second disk that belongs to the VM
A VM can have as many disks as you give it. For a data disk you want an **empty** one. Instead of writing a separate DataVolume, you can put a DataVolume *template* inside the VM, under `spec.dataVolumeTemplates`. KubeVirt creates it when the VM is created, and marks the VM as its **owner**. Convenient, and it ties the disk's life to the VM's: delete the VM, and the disk goes too. Day 5 tests exactly that; Day 6 decides whether that's what you want.

```yaml dataVolumeTemplates (annotated)
spec:
  dataVolumeTemplates:          # disks created with (and owned by) this VM
    - metadata:
        name: rocky1-data       # becomes a DataVolume and a PVC of this name
      spec:
        source:
          blank: {}             # an empty disk: CDI creates a blank disk.img
        storage:
          storageClassName: nfs-csi
          accessModes: [ReadWriteMany]
          resources:
            requests:
              storage: 5Gi
```

#### Finding the right disk inside the guest
Inside Linux, disks appear as `/dev/vda`, `/dev/vdb`, `/dev/vdc` in the order the guest discovers them. That order *usually* matches your `disks:` list, but not guaranteed, and it can change if you add a disk. Formatting the wrong one destroys data. So give the data disk a **serial number** in the manifest (`serial: data1`); Linux then makes a stable name for it, `/dev/disk/by-id/virtio-data1`, which always points at the right disk. Use that name in `/etc/fstab`.

```text
manifest: disks[1] name=data, serial=data1  ──►  guest: /dev/vdb  and  /dev/disk/by-id/virtio-data1 → ../../vdb
```

#### Growing a disk: three layers
Making a VM disk bigger has three separate layers, and each must grow:

```text
1. the PVC              kubectl patch pvc ... storage: 8Gi     needs: StorageClass allowVolumeExpansion AND a driver that can do it
2. the disk image       disk.img grows to fill the bigger PVC   needs: KubeVirt's ExpandDisks gate (week 22)
3. the filesystem       xfs_growfs /data inside the guest       needs: you
```

Whether layer 1 works on `nfs-csi` depends on your NFS driver version, which you tested in week 6. Plain NFS has no per-folder size limit, so some versions just record the new size without doing anything, and some don't support expansion at all. Step 6 shows you how to tell which you have.

#### Words you just met
| Word | Plain meaning |
|---|---|
| `dataVolume` volume | Use a DataVolume's PVC as a VM disk (waits for the import to finish) |
| `dataVolumeTemplates` | DataVolumes created with the VM and owned by it |
| Blank DataVolume | `source: blank: {}`: an empty disk |
| Disk serial | A label on a disk; the guest shows it as `/dev/disk/by-id/virtio-<serial>` |
| `bootOrder` | Which disk the virtual firmware tries to boot first (1 = first) |
| `xfs_growfs` | Grows an XFS filesystem to fill its (now bigger) disk |

### Do
1. **Make rocky1's user data.** Reuse last week's file, with rocky1's hostname, as a Secret (the file stays out of git):
   ```bash
   sed 's/hostname: fedora1/hostname: rocky1/' ~/fedora1-userdata.yaml > ~/rocky1-userdata.yaml
   kubectl -n vms create secret generic rocky1-userdata --from-file=userdata=$HOME/rocky1-userdata.yaml
   ```
   Rocky's own default user is called `rocky`; the `- default` line keeps it, and your `lab` user is added as before.

2. **Write `apps/vms/rocky1/vm.yaml`**: VM `rocky1` with `runStrategy: Always`, 2 cores, 2 GiB, a `root` disk (`bootOrder: 1`) from the `rocky1-root` DataVolume, a `data` disk with `serial: data1` from a `dataVolumeTemplates` entry `rocky1-data` (blank, 5Gi, `nfs-csi`, RWX), and a `cloudinit` disk from the `rocky1-userdata` Secret. Try it from the pieces in Learn and last week's `vm.yaml`; the full file is in the reference solution below. Check it before creating anything:
   ```bash
   kubectl apply -f apps/vms/rocky1/vm.yaml --dry-run=server
   ```
   You should see `virtualmachine.kubevirt.io/rocky1 created (server dry run)`.

3. **Apply it and log in.**
   ```bash
   kubectl apply -f apps/vms/rocky1/vm.yaml
   kubectl -n vms get dv,pvc
   kubectl -n vms wait vm rocky1 --for condition=Ready --timeout=10m
   sleep 60; vssh lab@vm/rocky1 -c 'head -2 /etc/os-release; lsblk; ls -l /dev/disk/by-id/'
   ```
   You should see a new DataVolume `rocky1-data` going to `Succeeded` (a blank disk takes seconds), then something like the block below. (The `wait` is on the VM, not the VMI: KubeVirt creates the VMI only once both disks are ready, and `kubectl wait` fails at once on an object that doesn't exist yet.)
   ```text
   NAME="Rocky Linux"
   VERSION="10.x (...)"
   NAME   MAJ:MIN RM   SIZE RO TYPE MOUNTPOINTS
   vda    253:0    0  11.3G  0 disk
   ├─vda1 253:1    0     1M  0 part
   ...
   └─vda4 253:4    0  10.5G  0 part /
   vdb    253:16   0   4.7G  0 disk
   vdc    253:32   0     1M  0 disk
   lrwxrwxrwx. 1 root root  9 ... virtio-data1 -> ../../vdb
   ```
   `vda` is the root disk (CDI grew the image to fill most of the 12Gi PVC, and cloud-init grew the root partition into it), `vdb` the data disk (a bit under 5G after overhead), `vdc` the tiny cloud-init disk. Your partition layout may differ. The `by-id` link confirms which one is `data1`. If the VMI never becomes Ready, `kubectl -n vms get vm rocky1` and the console (`virtctl -n vms console rocky1`) show how far it got. If the guest stops very early with a CPU-related error, Rocky 10's x86-64-v3 requirement isn't met by the CPU model: add `cpu: {model: host-passthrough, cores: 2}` under `domain` and restart.

4. **Format and mount the data disk, persistently.** Open a shell in the guest:
   ```bash
   vssh lab@vm/rocky1
   ```
   Then, **inside the guest**:
   ```bash
   sudo mkfs.xfs /dev/disk/by-id/virtio-data1
   sudo mkdir -p /data
   echo '/dev/disk/by-id/virtio-data1 /data xfs defaults,nofail 0 0' | sudo tee -a /etc/fstab
   sudo systemctl daemon-reload && sudo mount -a && df -h /data
   echo "written $(date)" | sudo tee /data/proof.txt
   echo "home file" > ~/home-proof.txt
   exit
   ```
   You should see `mkfs.xfs` print its layout, then `df` show `/dev/vdb  4.7G ... /data`. `nofail` means "if this disk is missing, boot anyway", so a missing data disk can never stop the VM from booting. `daemon-reload` tells systemd about the changed fstab. (Doing all of this with cloud-init's `disk_setup`, `fs_setup` and `mounts` sections instead is a good extension.)

5. **Restart the VM, and see that the data stayed.**
   ```bash
   virtctl -n vms restart rocky1
   sleep 90; vssh lab@vm/rocky1 -c 'cat /data/proof.txt ~/home-proof.txt; df -h /data'
   ```
   You should see both lines and `/data` mounted again. Compare with week 23 Day 2, where the file vanished: a new VMI, a new pod, but the same disks.

6. **Break it on purpose: grow the data disk.** Ask for 8Gi on the data PVC and watch each layer from Learn:
   ```bash
   kubectl -n vms patch pvc rocky1-data -p '{"spec":{"resources":{"requests":{"storage":"8Gi"}}}}'
   sleep 30
   kubectl -n vms get pvc rocky1-data
   kubectl -n vms describe pvc rocky1-data | sed -n '/Conditions/,$p'
   vssh lab@vm/rocky1 -c 'lsblk /dev/vdb; df -h /data'
   ```
   Then read which case you're in, and write it in `notes/week-24.md`:
   - **CAPACITY shows `8Gi`**: layer 1 worked (on NFS, the driver may simply have recorded the new size). Look at `lsblk`: if `vdb` is now about 7.5G, KubeVirt grew the image while running (layer 2, thanks to `ExpandDisks`); if not, restart the VM and look again. `df` still shows 4.7G, because layer 3 is yours: run `vssh lab@vm/rocky1 -c 'sudo xfs_growfs /data; df -h /data'` and you should see about 7.5G.
   - **CAPACITY stays `5Gi`** with a condition or event that never completes (such as `Resizing`, or a message that the driver doesn't support expansion): your NFS driver can't expand volumes. Nothing is wrong with your YAML. The PVC's request now says 8Gi and can't be lowered again (claims never shrink), which is harmless here.
   - **The patch is rejected**: read the message; it names the rule (for example, the class doesn't allow expansion).

   Either way you've practised the real procedure: check the class, raise the claim, watch the claim's status, check the guest, grow the filesystem.

7. **Commit:**
   ```bash
   git status --short | grep -i userdata      # must print nothing
   git add apps/vms/rocky1 notes && git commit -m "feat: rocky1 vm with imported root and data disk"
   ```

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
            secretRef:
              name: rocky1-userdata
```
:::

### Check yourself
:::details Why does `/data/proof.txt` survive a restart when last week's files didn't?
It's written to a PVC (`disk.img` on the NFS server), which outlives the VMI and its pod. A container disk's writes go to a temporary layer that's thrown away when the VMI stops.
:::

:::details Why use a disk `serial` rather than `/dev/vdb` in `/etc/fstab`?
`/dev/vdX` names follow discovery order, which can change when disks are added or reordered. `/dev/disk/by-id/virtio-<serial>` always points at the disk with that serial.
:::

:::details Which of rocky1's two DataVolumes belongs to the VM, and how can you tell?
`rocky1-data`, created from `dataVolumeTemplates`. `kubectl -n vms get dv rocky1-data -o jsonpath='{.metadata.ownerReferences[*].kind}'` prints `VirtualMachine`; the same command on `rocky1-root` prints nothing.
:::

:::details Growing a VM disk has three layers. Name them.
The PVC (needs the class and the driver to allow it), the disk image inside it (KubeVirt's `ExpandDisks`), and the filesystem inside the guest (`xfs_growfs` or `resize2fs`, done by you).
:::

Docs: kvdisks cdiapi expand

## Day 3: Snapshot and restore a VM
Goal: Enable volume snapshots on `nfs-csi`, snapshot rocky1, damage it, and restore it.

:::note
**Outside reading needed today: possibly one, only if step 1 fails.** Snapshot support lives in the NFS CSI driver's Helm chart, and its values have changed between versions. If step 1 doesn't give you the snapshot CRDs and a `snapshot-controller`, open the NFS driver's README (the `csinfs` link at the bottom of this day, `github.com/kubernetes-csi/csi-driver-nfs`) and look for the snapshot section and the chart values for your version. Everything else is on this page.
:::

### Learn (25 min)

#### The problem: "undo" for a whole computer
Before a risky change (an upgrade, a config experiment) you want a way back: "put this VM exactly as it was at 10 o'clock". A **snapshot** records the state of all of a VM's disks, plus its definition, at a moment in time. A **restore** puts a VM back to that moment.

Analogy: a photograph of a room before you rearrange the furniture. If you hate the result, you put everything back exactly where the photo shows it. Where it breaks down: a photo doesn't stop people moving things while you take it. A snapshot can, briefly, if the guest agent is there to help (below).

#### Three layers, three objects
A VM snapshot is built on Kubernetes' own **volume snapshots**, which are built on the storage driver:

```text
VirtualMachineSnapshot rocky1-before        (KubeVirt: "snapshot this whole VM")
 ├─ copy of the VM's spec                   (stored with the snapshot content)
 ├─ VolumeSnapshot for rocky1-root  ─┐
 └─ VolumeSnapshot for rocky1-data  ─┴─► snapshot-controller ─► NFS CSI driver ─► an archive of the volume's folder on the server
```

So it needs, from the bottom up:
1. **A CSI driver that can snapshot.** The NFS driver does it by making an archive (a `.tar.gz`) of the volume's folder on the server. That's a full copy, so it's slow for big disks and uses real space, but it works for a lab.
2. **The volume snapshot plumbing**: three CRDs (`VolumeSnapshot`, `VolumeSnapshotContent`, `VolumeSnapshotClass`) and the `snapshot-controller` that acts on them. Kubernetes doesn't ship these; the NFS driver's chart can install them.
3. **A `VolumeSnapshotClass`** naming the driver (`nfs.csi.k8s.io`), like a StorageClass but for snapshots.
4. **KubeVirt's `Snapshot` feature gate**, which you switched on in week 22.

#### Consistent snapshots and the guest agent
If the guest is halfway through writing a file when the snapshot is taken, the snapshot holds half a file: like pulling the power plug. The filesystem will recover, but an application might not. With the **guest agent** running, KubeVirt asks it to **freeze** the guest's filesystems (finish pending writes, pause new ones) for the moment of the snapshot, then thaw them. The snapshot records whether that happened in its **indications**: `Online` (the VM was running), plus `GuestAgent` (frozen properly) or `NoGuestAgent` (crash-consistent only).

#### Restore
A `VirtualMachineRestore` names a VM and a snapshot. The VM must be **stopped**. KubeVirt creates **new** PVCs from the volume snapshots (named like `restore-<id>-root`), and points the VM's volumes at them. Your original PVCs aren't overwritten; they're simply no longer used. Remember that: after a restore, "rocky1's root disk" is a different PVC.

#### The objects, annotated
```yaml A VirtualMachineSnapshot (annotated)
apiVersion: snapshot.kubevirt.io/v1beta1   # check: kubectl api-resources --api-group=snapshot.kubevirt.io
kind: VirtualMachineSnapshot
metadata:
  name: rocky1-before
  namespace: vms
spec:
  source:                    # what to snapshot
    apiGroup: kubevirt.io
    kind: VirtualMachine
    name: rocky1
```

```yaml A VirtualMachineRestore (annotated)
apiVersion: snapshot.kubevirt.io/v1beta1
kind: VirtualMachineRestore
metadata:
  name: rocky1-restore-1
  namespace: vms
spec:
  target:                    # which VM to put back
    apiGroup: kubevirt.io
    kind: VirtualMachine
    name: rocky1
  virtualMachineSnapshotName: rocky1-before   # to which moment
```

#### Words you just met
| Word | Plain meaning |
|---|---|
| VirtualMachineSnapshot | KubeVirt object: snapshot a whole VM (definition and disks) |
| VirtualMachineRestore | KubeVirt object: put a stopped VM back to a snapshot |
| VolumeSnapshot | Kubernetes object: a snapshot of one PVC |
| VolumeSnapshotClass | Which CSI driver makes snapshots, and with what settings |
| snapshot-controller | The cluster component that turns VolumeSnapshots into driver calls |
| Freeze / thaw | Pausing guest filesystem writes for a consistent snapshot, then resuming |
| Indications | A snapshot's notes on how it was taken (`Online`, `GuestAgent`, `NoGuestAgent`) |

### Do
1. **Check the plumbing, then enable it through the NFS driver's chart.** First see what's there:
   ```bash
   kubectl get crd | grep snapshot.storage.k8s.io
   kubectl get pods -A | grep -i snapshot
   kubectl api-resources --api-group=snapshot.kubevirt.io
   ```
   The last command shows KubeVirt's snapshot kinds and their APIVERSION (expect `snapshot.kubevirt.io/v1beta1`; if yours shows a newer version, use that in today's YAML). If the first two print nothing, enable the snapshot controller in the NFS driver's release. Keep the chart **version** you already have, so this doesn't also upgrade the driver:
   ```bash
   NFS_CHART=$(helm -n kube-system list -f '^csi-driver-nfs$' -o json | jq -r '.[0].chart'); echo $NFS_CHART
   helm -n kube-system upgrade csi-driver-nfs csi-driver-nfs/csi-driver-nfs --version ${NFS_CHART#csi-driver-nfs-} \
     --reuse-values --set externalSnapshotter.enabled=true
   kubectl get crd | grep snapshot.storage.k8s.io
   kubectl -n kube-system get deploy | grep -i snapshot
   ```
   You should see something like `csi-driver-nfs-v4.x.y`, then `Release "csi-driver-nfs" has been upgraded`, three CRDs (`volumesnapshotclasses`, `volumesnapshotcontents`, `volumesnapshots`, all `.snapshot.storage.k8s.io`), and a `snapshot-controller` Deployment. If the CRDs are still missing, read the driver's README (see the note at the top); a fallback is to install the CRDs from the `kubernetes-csi/external-snapshotter` repository at a release tag (its `client/config/crd` folder) and save them under `clusters/lab-k3s/storage/`. Write down `NFS_CHART` and the `--set` you used in `clusters/lab-k3s/storage/README.md`, so a rebuild repeats it.

2. **Write and apply the VolumeSnapshotClass.**
   ```yaml clusters/lab-k3s/storage/volumesnapshotclass.yaml
   apiVersion: snapshot.storage.k8s.io/v1
   kind: VolumeSnapshotClass
   metadata:
     name: csi-nfs-snapclass
     annotations:
       snapshot.storage.kubernetes.io/is-default-class: "true"   # used when nobody names a class
   driver: nfs.csi.k8s.io          # must match the StorageClass's provisioner
   deletionPolicy: Delete          # delete the archive when the VolumeSnapshot is deleted
   ```
   ```bash
   mkdir -p clusters/lab-k3s/storage
   kubectl apply -f clusters/lab-k3s/storage/volumesnapshotclass.yaml
   kubectl get volumesnapshotclass
   ```
   You should see `csi-nfs-snapclass   nfs.csi.k8s.io   Delete`.

3. **Snapshot the running VM.** First make sure the guest agent is connected (that's what makes it consistent):
   ```bash
   kubectl -n vms get vmi rocky1 -o jsonpath='{range .status.conditions[*]}{.type}={.status}{"\n"}{end}' | grep Agent
   ```
   You should see `AgentConnected=True`. Type the annotated snapshot into `/tmp/rocky1-before.yaml` (snapshots are actions, not desired state, so they don't go in git), apply it and wait:
   ```bash
   kubectl apply -f /tmp/rocky1-before.yaml
   kubectl -n vms wait vmsnapshot rocky1-before --for condition=Ready --timeout=15m
   kubectl -n vms get vmsnapshot rocky1-before -o jsonpath='{.status.indications}{"\n"}'
   kubectl -n vms get volumesnapshot
   ```
   This takes a few minutes, because the driver archives about 12 GiB of (mostly empty) disk. You should end with `condition met`, indications `["Online","GuestAgent"]`, and two VolumeSnapshots with `READYTOUSE true`, one per disk, with names starting `vmsnapshot-`. (Recent versions may also report a `sourceIndications` list with explanations; read it if present.) If it never becomes Ready, `kubectl -n vms describe vmsnapshot rocky1-before` and `kubectl describe volumesnapshot` show which layer is stuck; a VolumeSnapshot with no `snapshot-controller` running just sits there.

4. **Damage the VM**, on both disks:
   ```bash
   vssh lab@vm/rocky1 -c 'sudo rm /data/proof.txt; sudo rm -rf /etc/yum.repos.d; ls /data; sudo dnf repolist'
   ```
   You should see an empty `/data` listing and `dnf` complaining there are no repositories (something like `No repositories available`). The VM is now "broken": it can't install software and has lost data.

5. **Stop the VM and restore it.**
   ```bash
   virtctl -n vms stop rocky1
   kubectl -n vms wait vmi rocky1 --for=delete --timeout=5m
   ```
   Type the annotated restore into `/tmp/rocky1-restore-1.yaml`, then:
   ```bash
   kubectl apply -f /tmp/rocky1-restore-1.yaml
   kubectl -n vms wait vmrestore rocky1-restore-1 --for condition=Ready --timeout=15m
   kubectl -n vms get vmrestore
   virtctl -n vms start rocky1
   ```
   You should see `condition met` and the restore's COMPLETE column `true`. If the restore complains the VM is running, the stop hadn't finished: wait and re-apply. Restoring the archive takes a few minutes, like the snapshot did.

6. **Check it worked, and notice the new disks.**
   ```bash
   kubectl -n vms wait vm rocky1 --for condition=Ready --timeout=10m; sleep 60
   vssh lab@vm/rocky1 -c 'cat /data/proof.txt; ls /etc/yum.repos.d | head -3'
   kubectl -n vms get pvc
   kubectl -n vms get vm rocky1 -o jsonpath='{range .spec.template.spec.volumes[*]}{.name}{" -> "}{.dataVolume.name}{.persistentVolumeClaim.claimName}{"\n"}{end}'
   ```
   You should see your `written ...` line again and repo files such as `rocky.repo`: both disks are back as they were. The PVC list now has two **new** PVCs named like `restore-<long id>-root` and `restore-<long id>-data`, and the volume list shows rocky1 pointing at them. The original `rocky1-root` and `rocky1-data` still exist, unused. Write the new names in `notes/week-24.md`: Day 4 needs the current root PVC's name.

7. **Break it on purpose: a snapshot without the guest agent.**
   ```bash
   vssh lab@vm/rocky1 -c 'sudo systemctl stop qemu-guest-agent'
   sleep 20
   sed 's/rocky1-before/rocky1-noagent/' /tmp/rocky1-before.yaml | kubectl apply -f -
   kubectl -n vms wait vmsnapshot rocky1-noagent --for condition=Ready --timeout=15m
   kubectl -n vms get vmsnapshot -o custom-columns=NAME:.metadata.name,INDICATIONS:.status.indications
   ```
   You should see `rocky1-before` with `[Online GuestAgent]` and `rocky1-noagent` with `[Online NoGuestAgent]`. The snapshot still worked, but nothing paused the guest's writes: it's only crash-consistent, as if the power had been cut at that instant. Start the agent again and delete the extra snapshot (keep `rocky1-before`):

   ```bash
   vssh lab@vm/rocky1 -c 'sudo systemctl start qemu-guest-agent'
   kubectl -n vms delete vmsnapshot rocky1-noagent
   ```

8. **Commit** the snapshot plumbing:
   ```bash
   git add clusters/lab-k3s/storage notes && git commit -m "feat: volume snapshots on nfs-csi"
   ```

### Check yourself
:::details What must be in place before a VirtualMachineSnapshot can include disk data?
A CSI driver that supports snapshots, the volume snapshot CRDs and `snapshot-controller`, a `VolumeSnapshotClass` for that driver, and KubeVirt's `Snapshot` feature gate.
:::

:::details Why must the VM be stopped before a restore?
The restore replaces the VM's disks with new PVCs made from the snapshot. A running guest would be using the old disks while they're swapped underneath it.
:::

:::details What did the snapshot's indications say with and without the guest agent, and what's the difference?
`Online, GuestAgent` with it: filesystems were frozen, so the snapshot is consistent. `Online, NoGuestAgent` without it: crash-consistent only, like pulling the plug at that moment.
:::

:::details After the restore, which PVCs does rocky1 use?
New ones, named like `restore-<id>-root` and `restore-<id>-data`. The original `rocky1-root` and `rocky1-data` are left in place but no longer used.
:::

Docs: kvsnap volsnap csinfs

## Day 4: Clone a VM
Goal: Clone rocky1 into a new VM with the clone API, and clone a disk directly with a DataVolume, and know when to use each.

:::note
**Outside reading needed today: none.** Everything is on this page.
:::

### Learn (20 min)

#### Two kinds of copying
Sometimes you want a **second machine just like this one**: same disks, same settings, a new name. Sometimes you only want **one disk**: a "golden image" to start other VMs from, or a copy of a data disk to test with. KubeVirt and CDI give you one tool for each:

| You want | Use | Object | What it copies |
|---|---|---|---|
| A whole new VM | KubeVirt's clone API | `VirtualMachineClone` (`clone.kubevirt.io`) | VM definition + every disk |
| One disk | CDI | A `DataVolume` with `source: pvc` | One PVC into a new PVC |

#### How the VM clone works
The clone API is built on yesterday's snapshots, so it needs the same plumbing:

```text
VirtualMachineClone rocky1-to-rocky2
  1. take a temporary VirtualMachineSnapshot of rocky1
  2. create VM rocky2 from the snapshot's copy of the spec (new name, new MAC addresses, new SMBIOS serial)
  3. restore the snapshot's disks into new PVCs for rocky2
  4. delete the temporary snapshot
  phase: SnapshotInProgress → CreatingTargetVM → RestoreInProgress → Succeeded
```

Analogy: photocopying a filled-in form. The clone API copies the whole form and changes only the boxes you tell it to (the name, the hardware serial numbers). Where it breaks down: some "boxes" are written *inside* the guest's disk, and the clone API never reads those.

#### What a clone shares with its parent
That's the important part. Inside the disk, the clone is the same computer:

| Thing | Where it lives | After cloning |
|---|---|---|
| VM name | VM object | New (`rocky2`) |
| MAC address | VM object | New, by default |
| SMBIOS serial | VM object | New, by default |
| Files on the disks (`/data/proof.txt`) | disk | **Identical** |
| `/etc/machine-id` | root disk | **Identical** (a problem for some software: DHCP, logging, systemd-journald) |
| Hostname | set by cloud-init from user data | Depends: cloud-init reruns its first-boot steps when it sees a new *instance ID* (KubeVirt gives each VM its own), but rocky2 still uses rocky1's user data Secret, which says `hostname: rocky1` |
| SSH host keys | root disk | Often regenerated by cloud-init on a new instance; check yours |

So for real use, a clone should get its own user data, and you may need to reset `machine-id`. Today you just observe.

#### The disk clone, annotated
```yaml A disk clone with a DataVolume (annotated)
apiVersion: cdi.kubevirt.io/v1beta1
kind: DataVolume
metadata:
  name: rocky-golden
  namespace: vms
spec:
  source:
    pvc:                      # copy an existing PVC...
      namespace: vms
      name: ROOT_PVC          # ...rocky1's CURRENT root PVC (changed by yesterday's restore)
  storage:
    storageClassName: nfs-csi
    resources:
      requests:
        storage: 12Gi         # at least as big as the source
```

CDI picks the fastest method the storage offers: a **CSI clone** (the driver copies it), a **snapshot clone** (snapshot then restore), or a **host-assisted** copy (two pods stream the data across). Stop the VM first, so the copy isn't taken while the guest is writing.

#### Words you just met
| Word | Plain meaning |
|---|---|
| VirtualMachineClone | KubeVirt object that copies a whole VM, using snapshot and restore |
| Golden image | A prepared disk you copy to start new VMs from |
| `source: pvc` | A DataVolume that fills its PVC by copying another PVC |
| Host-assisted clone | CDI copies a disk through pods when the driver can't clone itself |
| machine-id | A unique ID for a Linux install, in `/etc/machine-id` |
| Instance ID | cloud-init's "is this a new machine?" marker; a new one reruns first-boot steps |

### Do
1. **Check the clone API version, then clone the whole VM.**
   ```bash
   kubectl api-resources --api-group=clone.kubevirt.io
   ```
   You should see `virtualmachineclones` with APIVERSION `clone.kubevirt.io/v1beta1` (use whatever your cluster shows). Save this as `/tmp/clone-vm.yaml` and apply it:
   ```yaml /tmp/clone-vm.yaml
   apiVersion: clone.kubevirt.io/v1beta1
   kind: VirtualMachineClone
   metadata:
     name: rocky1-to-rocky2
     namespace: vms
   spec:
     source:                      # copy from
       apiGroup: kubevirt.io
       kind: VirtualMachine
       name: rocky1
     target:                      # copy to (created by the clone)
       apiGroup: kubevirt.io
       kind: VirtualMachine
       name: rocky2
   ```
   ```bash
   kubectl apply -f /tmp/clone-vm.yaml
   kubectl -n vms get vmclone rocky1-to-rocky2 -w
   ```
   You should see the PHASE move through `SnapshotInProgress`, `CreatingTargetVM`, `RestoreInProgress` to `Succeeded`, over several minutes (the NFS driver copies every byte). Ctrl+C, then:
   ```bash
   kubectl -n vms get vm,pvc
   ```
   You should see `rocky2` and new `restore-…` PVCs for its disks. If the phase sticks at `SnapshotInProgress`, the snapshot plumbing from Day 3 is the place to look (`kubectl -n vms get vmsnapshot,volumesnapshot`).

2. **Compare the twins.** Start rocky2 if it isn't running, then ask both the same questions:
   ```bash
   virtctl -n vms start rocky2 2>/dev/null
   kubectl -n vms wait vm rocky2 --for condition=Ready --timeout=10m; sleep 60
   for vm in rocky1 rocky2; do
     echo "== $vm"
     vssh lab@vm/$vm -c 'hostname; cat /etc/machine-id; cat /data/proof.txt; ip -o link show eth0 | grep -o "link/ether [0-9a-f:]*"; sudo ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub'
   done
   ```
   You should see identical `machine-id` and `/data/proof.txt` lines, different `link/ether` MAC addresses, and probably the hostname `rocky1` on *both* (rocky2 uses rocky1's user data). The SSH key fingerprints may or may not differ, depending on whether cloud-init regenerated them. Write a "same / different" table in `notes/week-24.md` from what *you* saw. (`/data` must be mounted on rocky2 for the proof file: the fstab line came along with the disk, so it should be.)

3. **Clone only the root disk, from a stopped VM.** Yesterday's restore gave rocky1 a new root PVC, so look up its current name first:
   ```bash
   ROOT=$(kubectl -n vms get vm rocky1 -o jsonpath='{.spec.template.spec.volumes[?(@.name=="root")].dataVolume.name}{.spec.template.spec.volumes[?(@.name=="root")].persistentVolumeClaim.claimName}')
   echo $ROOT
   virtctl -n vms stop rocky1
   kubectl -n vms wait vmi rocky1 --for=delete --timeout=5m
   ```
   You should see a name like `restore-1a2b…-root`. Type the annotated disk clone into `/tmp/clone-dv.yaml`, replacing `ROOT_PVC` with `$ROOT`'s value (or run `sed -i "s/ROOT_PVC/$ROOT/" /tmp/clone-dv.yaml`), then:
   ```bash
   kubectl apply -f /tmp/clone-dv.yaml
   kubectl -n vms get dv rocky-golden -w
   ```
   You should see phases such as `CloneScheduled` or `CSICloneInProgress` / `CloneInProgress`, then `Succeeded`. Press Ctrl+C. The phase name told you which method CDI picked; the annotations show it too. Then start rocky1 again:

   ```bash
   kubectl -n vms get dv rocky-golden -o jsonpath='{.metadata.annotations}' | tr ',' '\n' | grep -i clone
   virtctl -n vms start rocky1
   ```

4. **Break it on purpose: a target smaller than the source.**
   ```bash
   sed -e 's/name: rocky-golden/name: too-small/' -e 's/storage: 12Gi/storage: 5Gi/' /tmp/clone-dv.yaml | kubectl apply -f -
   kubectl -n vms get dv too-small 2>&1
   kubectl -n vms get dv too-small -o jsonpath='{range .status.conditions[*]}{.type}={.status} {.message}{"\n"}{end}' 2>/dev/null
   ```
   You should see the request refused, either straight away by CDI's admission webhook with a message like `target resources requests storage size is smaller than the source`, or as a DataVolume whose conditions say the same. A disk can't be poured into a smaller bucket. Delete it if it was created:

   ```bash
   kubectl -n vms delete dv too-small --ignore-not-found
   ```

5. **Clean up rocky2**, and look at what's left:
   ```bash
   kubectl -n vms delete vm rocky2
   kubectl -n vms delete vmclone rocky1-to-rocky2
   sleep 20; kubectl -n vms get dv,pvc
   ```
   Note which of rocky2's `restore-…` PVCs disappeared with it and which (if any) stayed; Day 5 explains the rule. Delete any leftover rocky2 PVCs by name. Keep `rocky-golden` for Day 5.

6. **Commit your notes:**
   ```bash
   git add notes && git commit -m "notes: vm and disk clones"
   ```

**Break/fix.** Step 4 above: clone a disk into a smaller DataVolume. Predict where the error appears.

:::details Break/fix answer (try it first)
The clone is refused because the target must be at least as large as the source: either by the admission webhook (the `kubectl apply` itself fails) or in the DataVolume's conditions. Ask for the same size or more; with the `storage` API you can also leave the size out, and CDI uses the source's size.
:::

### Check yourself
:::details When would you clone a whole VM, and when only a disk?
A whole VM (`VirtualMachineClone`) when you want another machine with the same definition and disks. Only a disk (`DataVolume` with `source: pvc`) for a golden image to start other VMs from, or a copy of one disk for testing.
:::

:::details What stays identical between a VM and its clone unless you change it?
Everything inside the disks: files, `/etc/machine-id`, installed software, and settings that cloud-init doesn't redo. Here the hostname too, because the clone shares rocky1's user data. The clone API changes only the VM object's identity (name, MACs, SMBIOS serial).
:::

:::details What does the clone API rely on underneath?
VM snapshots and restores, so it needs the `Snapshot` gate, the snapshot CRDs and controller, and a VolumeSnapshotClass for the storage driver.
:::

:::details Why did you look up rocky1's root PVC name instead of using `rocky1-root`?
Yesterday's restore created a new PVC (`restore-…-root`) and pointed the VM at it. `rocky1-root` still exists, but it holds the old, pre-restore disk.
:::

Docs: kvclone cdi kvsnap

## Day 5: What happens to disks when you delete a VM
Goal: Delete VMs in different ways and record exactly which disks, PVCs and NFS directories survive.

:::note
**Outside reading needed today: none.** Everything is on this page.
:::

### Learn (25 min)

#### The problem: "I deleted the VM. Where's my data?"
Deleting a VM in Kubernetes isn't one action; it's a chain of deletions, and whether a disk survives depends on where the chain stops. People lose data here not because Kubernetes is cruel, but because they didn't know which links were in the chain. Today you find out by experiment, and write it down so you never have to guess.

#### Owners and garbage collection
Every object can name an **owner** in its `metadata.ownerReferences`. When an owner is deleted, Kubernetes' **garbage collector** deletes everything it owns, then everything *those* own, and so on. That's how deleting a Deployment removes its ReplicaSets and pods.

Analogy: a family tree of belongings. When a parent moves out, everything labelled "belongs to parent" goes too, including the children's things labelled "belongs to child of parent". Anything without a label stays in the house. Where it breaks down: in a real house you'd notice the van; Kubernetes empties the rooms silently.

For a VM, the chain looks like this:

```text
VirtualMachine deltest
 ├─ owns ─► DataVolume deltest-data  (from dataVolumeTemplates)
 │            └─ owns ─► PVC deltest-data
 │                          └─ bound to PV pvc-…  ──reclaimPolicy: Delete──► NFS folder removed
 └─ (no owner link) DataVolume deltest-root  (you created it separately)  ──► survives
```

#### Three things that change the outcome
1. **Templated or standalone?** A DataVolume from `dataVolumeTemplates` is owned by the VM; one you applied separately isn't.
2. **`--cascade=orphan`.** `kubectl delete vm deltest --cascade=orphan` deletes the VM but tells the garbage collector to leave its dependents alone. They stay, with an owner reference pointing at nothing.
3. **The StorageClass's `reclaimPolicy`.** When a PVC is deleted, its PV follows the policy: `Delete` (what `nfs-csi` uses) makes the driver remove the volume's folder on the NFS server; `Retain` keeps the PV and the folder for a human to deal with.

Container disks keep nothing anyway. VM snapshots are separate objects; whether they outlive their VM is something you'll check on your version today.

#### Words you just met
| Word | Plain meaning |
|---|---|
| `ownerReferences` | Metadata naming an object's owner |
| Garbage collector | The Kubernetes component that deletes objects whose owner is gone |
| Cascading delete | Deleting an owner and, through the garbage collector, everything it owns |
| `--cascade=orphan` | Delete only the object itself; leave its dependents |
| `reclaimPolicy` | What happens to a PV (and its data) when its PVC is deleted: `Delete` or `Retain` |
| Orphan | A dependent whose owner no longer exists |

### Do
1. **Build a test VM `deltest`.** Its root disk is a standalone DataVolume cloned from `rocky-golden`; its data disk comes from a template. Save as `/tmp/deltest.yaml` (a throwaway, not for git):
   ```yaml /tmp/deltest.yaml
   apiVersion: cdi.kubevirt.io/v1beta1
   kind: DataVolume
   metadata:
     name: deltest-root            # standalone: nobody owns it
     namespace: vms
   spec:
     source:
       pvc: {namespace: vms, name: rocky-golden}
     storage:
       storageClassName: nfs-csi
       resources: {requests: {storage: 12Gi}}
   ---
   apiVersion: kubevirt.io/v1
   kind: VirtualMachine
   metadata:
     name: deltest
     namespace: vms
   spec:
     runStrategy: Halted
     dataVolumeTemplates:
       - metadata:
           name: deltest-data      # templated: owned by the VM
         spec:
           source: {blank: {}}
           storage:
             storageClassName: nfs-csi
             accessModes: [ReadWriteMany]
             resources: {requests: {storage: 1Gi}}
     template:
       spec:
         domain:
           cpu: {cores: 1}
           memory: {guest: 1Gi}
           devices:
             disks:
               - {name: root, disk: {bus: virtio}}
               - {name: data, disk: {bus: virtio}}
               - {name: cloudinit, disk: {bus: virtio}}
             interfaces:
               - {name: default, masquerade: {}}
         networks:
           - {name: default, pod: {}}
         volumes:
           - {name: root, dataVolume: {name: deltest-root}}
           - {name: data, dataVolume: {name: deltest-data}}
           - {name: cloudinit, cloudInitNoCloud: {secretRef: {name: rocky1-userdata}}}
   ```
   ```bash
   kubectl apply -f /tmp/deltest.yaml
   kubectl -n vms wait dv deltest-root deltest-data --for condition=Ready --timeout=20m
   virtctl -n vms start deltest
   kubectl -n vms wait vm deltest --for condition=Ready --timeout=10m
   virtctl -n vms stop deltest
   ```
   You should see both DataVolumes become ready (the clone takes a few minutes), the VM start and stop. Starting it once proves the disks really work.

2. **Record the starting state**, with a small helper so you can repeat it after each delete:
   ```bash
   state() {
     kubectl -n vms get vm,dv,pvc,vmsnapshot 2>/dev/null | grep -E 'NAME|deltest'
     kubectl get pv | grep 'vms/deltest'
     for pv in $(kubectl get pv -o jsonpath='{range .items[?(@.spec.claimRef.namespace=="vms")]}{.metadata.name}{" "}{.spec.claimRef.name}{"\n"}{end}' | awk '/deltest/{print $1}'); do
       sudo test -d /srv/nfs/k3s/$pv && echo "NFS folder present: $pv"
     done
   }
   state
   kubectl -n vms get dv deltest-data -o jsonpath='{.metadata.ownerReferences[*].kind}{"\n"}'
   kubectl -n vms get dv deltest-root -o jsonpath='{.metadata.ownerReferences[*].kind}{"\n"}'
   ```
   You should see the VM, two DVs and two PVCs, two PVs, two "NFS folder present" lines, then `VirtualMachine` (deltest-data has an owner) and an empty line (deltest-root has none). Keep the output in `notes/week-24.md` as "before". Note: the helper finds NFS folders through PVs, so once a PV is gone it can't name the folder; `sudo ls /srv/nfs/k3s/` before and after shows it directly.

3. **Delete normally**, and see what's left:
   ```bash
   sudo ls /srv/nfs/k3s/ > /tmp/nfs-before.txt
   kubectl -n vms delete vm deltest
   sleep 30; state
   sudo ls /srv/nfs/k3s/ | diff /tmp/nfs-before.txt - 
   ```
   You should see only `deltest-root` (DV, PVC, PV and folder) left. `deltest-data` is gone at every level: DV, PVC, PV, and its NFS folder (the `diff` shows one `<` line, the removed folder). That's the full cascade plus `reclaimPolicy: Delete`. Write it down.

4. **Recreate, then delete with `--cascade=orphan`:**
   ```bash
   kubectl apply -f /tmp/deltest.yaml
   kubectl -n vms wait dv deltest-data --for condition=Ready --timeout=10m
   kubectl -n vms delete vm deltest --cascade=orphan
   sleep 30; state
   kubectl -n vms get dv deltest-data -o jsonpath='{.metadata.ownerReferences[*].name}{"\n"}'
   ```
   You should see `deltest-data` still there (DV, PVC, PV, folder), with an owner reference still naming `deltest`, a VM that no longer exists: an orphan. This is how you delete a VM but keep its templated disks. Now clean up by hand, and watch the cascade from the DV down:
   ```bash
   kubectl -n vms delete dv deltest-data
   sleep 20; state
   ```
   The data disk's PVC, PV and folder go with it.

5. **Snapshots and a deleted VM.** Recreate deltest once more, snapshot it, then delete the VM:
   ```bash
   kubectl apply -f /tmp/deltest.yaml
   kubectl -n vms wait dv deltest-data --for condition=Ready --timeout=10m
   kubectl apply -f - <<'EOF'
   apiVersion: snapshot.kubevirt.io/v1beta1
   kind: VirtualMachineSnapshot
   metadata:
     name: deltest-snap
     namespace: vms
   spec:
     source: {apiGroup: kubevirt.io, kind: VirtualMachine, name: deltest}
   EOF
   kubectl -n vms wait vmsnapshot deltest-snap --for condition=Ready --timeout=15m
   kubectl -n vms delete vm deltest
   sleep 30; state; kubectl -n vms get volumesnapshot
   ```
   Record what you see: does `deltest-snap` still exist, and do its VolumeSnapshots? Behaviour has differed between KubeVirt versions, which is exactly why you test it. If the snapshot survived, the disk data is still recoverable, but a restore needs a target VM. The safe route is: re-apply the VM from git (here, `/tmp/deltest.yaml`), stop it, then restore onto it. (Some recent versions can restore into a VM that doesn't exist yet; check `kubectl explain vmrestore.spec` on your cluster if you're curious.)

6. **Write the survival table** in `notes/week-24.md`, from your own results:
   ```text notes/week-24.md (fill in from what you saw)
   | Disk kind                  | Normal delete of VM | Delete with --cascade=orphan |
   |----------------------------|---------------------|------------------------------|
   | Container disk             | nothing to keep     | nothing to keep              |
   | Templated DataVolume       | ?                   | ?                            |
   | Standalone DataVolume      | ?                   | ?                            |
   | Standalone PVC             | ?                   | ?                            |
   | VirtualMachineSnapshot     | ?                   | ?                            |
   ```
   (For "standalone PVC" you can reason from the standalone DV case: nothing owns it, so it survives.)

7. **Clean up and commit.**
   ```bash
   kubectl -n vms delete vmsnapshot deltest-snap --ignore-not-found
   kubectl -n vms delete dv deltest-root deltest-data --ignore-not-found
   sleep 20; state                      # should print only headers
   git add notes && git commit -m "notes: what survives deleting a vm"
   ```

**Break/fix.** Before running steps 3 and 4, predict for each disk whether it survives a normal delete and an orphan delete. Then compare.

:::details Break/fix answer (try it first)
Normal delete: the templated `deltest-data` is deleted with the VM (DV, PVC, PV and NFS folder, because `nfs-csi` reclaims with `Delete`); the standalone `deltest-root` survives. Orphan delete: both survive, and `deltest-data` keeps an owner reference to a VM that no longer exists. Deleting that orphaned DV by hand then removes its PVC, PV and folder.
:::

### Check yourself
:::details Which of rocky1's disks would you lose if you deleted the VM with a normal delete?
The data disk, because it came from `dataVolumeTemplates` and is owned by the VM. The root disk, created as a standalone DataVolume, survives. Day 3's restore swapped in new `restore-…` PVCs, so check rather than assume: run the `ownerReferences` command from step 2 on the DataVolumes and PVCs rocky1 really uses now.
:::

:::details How would you make a templated disk survive deleting its VM?
Delete the VM with `--cascade=orphan`, or better, don't template it: make it a standalone DataVolume (tomorrow's change). A StorageClass with `reclaimPolicy: Retain` would also keep the data on the server, though the PVC would still go.
:::

:::details What does the `nfs-csi` reclaim policy do to the data when a PVC is deleted?
It's `Delete`, so the PV is deleted and the NFS driver removes the volume's folder (with `disk.img`) from the export. The data is gone.
:::

:::details What is an orphan, and how did you make one?
A dependent whose owner no longer exists. `kubectl delete vm deltest --cascade=orphan` deleted the VM but left `deltest-data`, whose owner reference still names `deltest`.
:::

Docs: kvdisks gc pv

## Day 6 (weekend): Storage from git, and recovery
Goal: Restructure rocky1 so its data survives deletion, and prove it by deleting and recreating the VM from git. Allow about 3 hours.

:::note
**Outside reading needed today: none.** Today uses Days 1 to 5; each piece is recapped where you need it.
:::

### Learn (20 min)

#### The gate, and what it asks of storage
The phase 6 gate wants "a VM with an imported root disk and a data disk, ... defined entirely in git manifests, and **recoverable after you delete and recreate it**". Day 5 showed the problem with rocky1 as it stands: its data disk came from `dataVolumeTemplates`, so a plain `kubectl delete vm rocky1` would take the data with it. Today you make survival a property of the *design*, not of remembering `--cascade=orphan`.

#### The design: disks that nobody owns
Keep the important disks as **standalone DataVolumes**, each in its own file, and have the VM only *refer* to them:

```text apps/vms/rocky1/ after today
kustomization.yaml   lists the three files below
root-dv.yaml         DataVolume rocky1-os     (standalone: no owner)
data-dv.yaml         DataVolume rocky1-files  (standalone: no owner)
vm.yaml              VirtualMachine rocky1    (no dataVolumeTemplates; volumes point at the two DVs)
apply.sh             creates the user data Secret, then kubectl apply -k
```

Delete the VM, and the garbage collector finds nothing it owns. Re-apply, and the VM picks up the same disks.

Analogy: a car and its boot (trunk) contents. With templated disks, the luggage is welded into the car: scrap the car, lose the luggage. With standalone disks, the luggage is in a locker the car is given a key to. Scrap the car, buy a new one, hand it the same key.

#### Why re-applying a finished DataVolume is safe
A DataVolume does its import or clone **once**. When its phase is `Succeeded`, CDI leaves it alone; applying the same file again changes nothing (and kubectl sends no change at all if the file is identical). So the same `kubectl apply -k` works for "first build" and for "the VM was deleted, bring it back".

There's one honest limit. Today you *migrate* the existing disks by cloning them (`source: pvc`), and then remove the old PVCs. The files in git then describe how the disks were made, but on a brand-new cluster their source wouldn't exist. Rebuilding from nothing needs a backup of the disk *data* outside the cluster, which is week 30 (disaster recovery). Today's goal is narrower and is exactly the gate's: delete the VM object, recreate it from git, data intact.

#### Moving the data across
rocky1 currently runs on the `restore-…` PVCs from Day 3. You'll stop it, clone each disk into a new standalone DataVolume with a clean name, switch the VM to them, check, and only then clean up the old PVCs. Copy, check, then delete: never the other order.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Standalone DataVolume | A DataVolume you create yourself; nothing owns it, so it outlives any VM |
| Migration (of a disk) | Copying data to a new disk, switching over, then retiring the old one |
| Idempotent | Safe to run again: the second run changes nothing |

### Do
1. **Find rocky1's current disks and stop it.**
   ```bash
   cd ~/k8s-lab && git switch phase-06/week-24-vm-storage
   vssh lab@vm/rocky1 -c 'ls /data; cat /data/proof.txt'
   vol() { kubectl -n vms get vm rocky1 -o jsonpath="{.spec.template.spec.volumes[?(@.name==\"$1\")].dataVolume.name}{.spec.template.spec.volumes[?(@.name==\"$1\")].persistentVolumeClaim.claimName}"; }
   ROOT=$(vol root); DATA=$(vol data); echo "root=$ROOT data=$DATA"
   kubectl -n vms get pvc $ROOT $DATA
   virtctl -n vms stop rocky1
   kubectl -n vms wait vmi rocky1 --for=delete --timeout=5m
   ```
   You should see your proof file, two `restore-…` names, and their capacities (the data one may say `8Gi` if Day 2's expansion worked). Note both capacities.

2. **Clone each disk into a standalone DataVolume**, written straight into git:
   ```bash
   cat > apps/vms/rocky1/root-dv.yaml <<EOF
   apiVersion: cdi.kubevirt.io/v1beta1
   kind: DataVolume
   metadata:
     name: rocky1-os
     namespace: vms
   spec:
     source:
       pvc: {namespace: vms, name: $ROOT}   # migrated from the Day 3 restore; see Learn
     storage:
       storageClassName: nfs-csi
       accessModes: [ReadWriteMany]
       resources: {requests: {storage: 12Gi}}
   EOF
   sed -e 's/name: rocky1-os/name: rocky1-files/' -e "s/name: $ROOT/name: $DATA/" \
       -e 's/storage: 12Gi/storage: 5Gi/' apps/vms/rocky1/root-dv.yaml > apps/vms/rocky1/data-dv.yaml
   cat apps/vms/rocky1/data-dv.yaml
   ```
   `<<EOF` without quotes fills in `$ROOT`. Check `data-dv.yaml` says `rocky1-files`, the data PVC's name, and a size **at least** the data PVC's capacity from step 1 (change `5Gi` to `8Gi` if that's what it showed; a smaller target is refused, as on Day 4). Then:
   ```bash
   kubectl apply -f apps/vms/rocky1/root-dv.yaml -f apps/vms/rocky1/data-dv.yaml
   kubectl -n vms get dv rocky1-os rocky1-files -w
   ```
   You should see both reach `Succeeded` after a few minutes. Ctrl+C.

3. **Point the VM at the new disks.** Edit `apps/vms/rocky1/vm.yaml`: delete the whole `dataVolumeTemplates:` section, and change the two volumes to:
   ```yaml
         volumes:
           - name: root
             dataVolume:
               name: rocky1-os
           - name: data
             dataVolume:
               name: rocky1-files
   ```
   Then add the kustomization and the apply script:
   ```bash
   cat > apps/vms/rocky1/kustomization.yaml <<'EOF'
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   resources:
     - root-dv.yaml
     - data-dv.yaml
     - vm.yaml
   EOF
   cat > apps/vms/rocky1/apply.sh <<'EOF'
   #!/bin/bash
   # Recreate rocky1 from git. The user data file lives outside the repo.
   set -euo pipefail
   kubectl -n vms create secret generic rocky1-userdata \
     --from-file=userdata=$HOME/rocky1-userdata.yaml --dry-run=client -o yaml | kubectl apply -f -
   kubectl apply -k "$(dirname "$0")"
   EOF
   chmod +x apps/vms/rocky1/apply.sh
   apps/vms/rocky1/apply.sh
   ```
   You should see the Secret `unchanged` (or `configured`), both DataVolumes `unchanged` (they're finished, so nothing happens: the idempotent part), and `virtualmachine.kubevirt.io/rocky1 configured`. The `virtctl stop` in step 1 set the live `runStrategy` to `Halted`; the file says `Always`, so this apply starts the VM again.

4. **Check the VM runs on the new disks with its data.**
   ```bash
   kubectl -n vms wait vm rocky1 --for condition=Ready --timeout=10m; sleep 60
   vssh lab@vm/rocky1 -c 'cat /data/proof.txt; df -h / /data'
   echo "root=$(vol root) data=$(vol data)"
   kubectl -n vms get dv rocky1-os rocky1-files -o custom-columns=NAME:.metadata.name,OWNERS:.metadata.ownerReferences[*].kind
   ```
   You should see the proof file, both filesystems mounted, `root=rocky1-os data=rocky1-files`, and `<none>` in the OWNERS column for both: nobody owns them. If `/data` isn't mounted, the disk serial is still `data1` (it's on the disk slot, which you didn't change), so check `lsblk` and run this to mount it:

   ```bash
   sudo mount -a
   ```

5. **Prove recovery: delete the VM and bring it back from git.**
   ```bash
   vssh lab@vm/rocky1 -c 'echo "survives $(date)" | sudo tee /data/recovery.txt'
   kubectl -n vms delete vm rocky1
   sleep 30; kubectl -n vms get vm,dv,pvc | grep -E 'NAME|rocky1-(os|files)'
   date +%T; apps/vms/rocky1/apply.sh
   kubectl -n vms wait vm rocky1 --for condition=Ready --timeout=10m; sleep 60
   vssh lab@vm/rocky1 -c 'cat /data/recovery.txt'; date +%T
   ```
   You should see, after the delete, no VM but both DataVolumes and PVCs still there; then the VM back, and your `survives …` line. Write the recovery time in `notes/week-24.md`. That's the storage half of the phase 6 gate.

6. **Clean up the week's leftovers.** List every PVC in `vms` that rocky1 does **not** use, review the list, then delete:
   ```bash
   kubectl -n vms get pvc -o name | grep -v -E 'rocky1-(os|files)$'
   kubectl -n vms get dv,vmsnapshot,vmrestore
   ```
   You should see things like the old `rocky1-root` and `rocky1-data`, the `restore-…` PVCs, `rocky-golden` and the `rocky1-before` snapshot and restore. Read the list carefully (nothing else in `vms` should use a PVC: the Fedora VMs use container disks), then delete what you don't want to keep, for example:
   ```bash
   kubectl -n vms delete vmrestore --all
   kubectl -n vms delete vmsnapshot rocky1-before
   kubectl -n vms get dv -o name | grep -v -E 'rocky1-(os|files)$' | xargs -r kubectl -n vms delete
   kubectl -n vms get pvc -o name | grep -v -E 'rocky1-(os|files)$' | xargs -r kubectl -n vms delete
   sleep 20; kubectl -n vms get pvc; kubectl get volumesnapshot -A
   ```
   You should end with exactly two PVCs, `rocky1-os` and `rocky1-files`, and no VolumeSnapshots. `sudo ls /srv/nfs/k3s/` shows the remaining folders: two for rocky1, plus any from week 6 (such as the `shared` claim).

7. **Write `notes/week-24.md`**: the survival table from Day 5, the expansion result from Day 2, the same/different table from Day 4, and today's recovery time. Check no user data is in the repo, then commit, push, open a pull request and merge:
   ```bash
   git status --short | grep -i userdata      # must print nothing
   git add apps clusters notes && git commit -m "notes: week 24 vm storage" && git push -u origin phase-06/week-24-vm-storage
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

**Break/fix.** Step 5 above: delete the VM and re-apply; the data disk must still contain your file. Predict what would have happened if you'd run step 5 *before* today's changes.

:::details Break/fix answer (try it first)
Before today, the data disk came from `dataVolumeTemplates` and was owned by the VM, so deleting the VM would have deleted its DataVolume, PVC, PV and NFS folder: `recovery.txt` gone for good, and re-applying would have created a fresh blank data disk. With standalone DataVolumes nothing is owned by the VM, so the delete only removes the VM object, and re-applying reattaches the same disks. If your file is gone after today's version, check `ownerReferences` on the DataVolumes: something still owns them.
:::

### Check yourself
:::details Does deleting rocky1 still lose any data? Which part of the gate does that cover?
No: both disks are standalone DataVolumes, so they survive and the VM picks them up again on re-apply. That covers "recoverable after you delete and recreate it" (week 25 adds the Service part).
:::

:::details Why is re-applying a finished DataVolume safe?
CDI imports or clones a DataVolume once. When it's `Succeeded`, applying the same file again changes nothing.
:::

:::details What would you need to back up outside the cluster to survive losing the NFS server?
The disk data itself (the `disk.img` files, or snapshots exported elsewhere), plus the user data files kept outside git. Git holds the definitions, not the bytes. Week 30 covers this.
:::

:::details Why did you clone the disks before deleting any old PVCs?
Copy, check, then delete. If the clone or the switch had failed, the original data would still be there to try again.
:::

Docs: cdi kvdisks kvsnap
