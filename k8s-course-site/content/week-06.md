---
week: 6
phase: 2
title: Storage
short: Storage
cluster: lab-k3s
branch: phase-02/week-06-storage
summary: PersistentVolumes and Claims, StorageClasses, access modes, reclaim policies, volume expansion, and mounting volumes into pods.
lede: Storage is only 10% of the CKA, but KubeVirt in phase 6 is built on it. This week you provision volumes by hand and dynamically, add an NFS-backed StorageClass that gives you shared and expandable volumes, and run a StatefulSet.
links: vols pv sc sts
---
Week 5 was about how pods talk. This week is about what happens to their data. A container's own files vanish when it restarts, so anything worth keeping needs to live somewhere else. You will start with temporary shared space, build permanent storage by hand so you see every moving part, and then let Kubernetes do it for you.

K3s's `local-path` class is fine for one node but can't share or grow a volume. Midweek you'll add an NFS export on the Rocky host and the NFS CSI driver, which gives lab-k3s a second StorageClass with ReadWriteMany and expansion. You'll reuse the same NFS server for lab-kubeadm in week 11 and for live migration in week 26.

Each day has the same shape as before: **Learn** (plain-English teaching, read it first), **Do** (steps, each with what you should see), **Check yourself** (answers hidden until you click). If a day needs a page on another website, a box at the top of the day says so in bold. Links at the bottom are optional extras.

### This week's git habit
- Do the labs on lab-k3s and commit the manifests under `phase-02-cka-core/week-06/`.
- Practise with only the kubernetes.io docs open when you do the drills.
- Fix last week's break/fix scenario from `drills/` without notes, then add a new one.
- Every day ends with a commit on the branch `phase-02/week-06-storage`; the weekend merges it.

## Day 1: Volumes inside a pod
Goal: Use the ephemeral volume types confidently, and know which data survives which event.

:::note
**Outside reading needed today: none.** Everything is on this page. The optional tutorial at the bottom is an extra.
:::

### Learn (20 min)

#### The problem
A container's filesystem is like a whiteboard in a meeting room: whatever you write is gone when the room is reset. If a container crashes and Kubernetes starts a new one, the new one begins with a clean image and none of the files the old one made. For a web server that is fine. For a database, a log, or a cache you want to share between two containers, it is not.

#### The analogy: a shared drawer in the room
A **volume** is a drawer that you bolt into the meeting room. The people (containers) can come and go, and whatever is in the drawer stays. Where the analogy breaks: there are different kinds of drawer. Some are thrown away when the room is demolished (the pod is deleted). Others are in a separate storage building and survive even that. The rest of this week is mostly about the second kind.

#### How a volume is wired up
You do it in two places, and both must agree on the name:
1. In the pod's `spec.volumes`: declare the volume and say what kind it is.
2. In each container's `volumeMounts`: say which volume to attach and at which path.

```yaml A shared scratch folder (annotated)
spec:
  containers:
    - name: writer
      image: busybox:stable
      volumeMounts:
        - name: work            # must match a name under volumes below
          mountPath: /work      # where it appears inside THIS container
    - name: reader
      image: busybox:stable
      volumeMounts:
        - name: work            # same volume, so the same files
          mountPath: /work
  volumes:
    - name: work                # the name the mounts refer to
      emptyDir: {}              # the kind of volume: an empty folder made at pod start
```

#### The kinds you will meet today
- **`emptyDir`**: an empty folder created when the pod starts on a node and deleted when the pod is removed. It survives container restarts, and both containers in the pod can use it. `medium: Memory` backs it with RAM instead of disk (fast, and counted against the container's memory limit). `sizeLimit` caps it.
- **`hostPath`**: a folder on the node itself. It ties your pod to one node's files and gives a container access to the host, so it is a security risk. It is for system agents and for things like kubeadm's control plane, not for application data.
- **`configMap`, `secret`, `downwardAPI`**: present Kubernetes data as files. `downwardAPI` lets a pod read facts about itself, like its own labels. **`projected`** combines several of these into one folder.
- **`persistentVolumeClaim`**: the pod asks for storage that lives outside the pod entirely. That is Day 2.

#### Who survives what
| Data lives in | Container restarts | Pod deleted | Node lost |
|---|---|---|---|
| The container's own filesystem | lost | lost | lost |
| `emptyDir` | kept | lost | lost |
| `hostPath` | kept | kept (if it runs on the same node again) | lost |
| `persistentVolumeClaim` | kept | kept | kept (if the storage is not on that node) |

#### Words you just met
| Word | Meaning |
|---|---|
| Volume | A folder attached to a pod, declared in `spec.volumes` |
| Mount | Attaching a volume to a path inside a container |
| `emptyDir` | A temporary folder that lives as long as the pod |
| `hostPath` | A folder from the node's own filesystem |
| `projected` | One folder built from several sources |

### Do
1. **Start the branch and a namespace.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-02/week-06-storage
   mkdir -p phase-02-cka-core/week-06 && cd $_
   kubectl create ns st && kubectl config set-context --current --namespace=st
   ```

2. **Write `shared.yaml`.** A pod `shared` with two busybox containers sharing an `emptyDir` named `work`. The `writer` appends the date to `/work/log` every 5 seconds; the `reader` runs `tail -f /work/log`. Use the annotated example above as a model (the reference solution is at the end). Apply it and read what the reader sees:
   ```bash
   kubectl apply -f shared.yaml
   kubectl get pod shared
   kubectl logs shared -c reader
   ```
   You should see `2/2 Running` and then a growing list of dates, like `Tue Dec 15 10:02:11 UTC 2026`. `-c reader` names the container, which you need whenever a pod has more than one. If the reader is empty, the writer has not started yet or the mount paths do not match.

3. **Find out what survives a container restart and what does not.** First kill the writer container from the host (the kubelet restarts it in place), then delete the whole pod:
   ```bash
   sudo k3s crictl stop $(sudo k3s crictl ps --name writer -q)
   kubectl get pod shared
   kubectl exec shared -c reader -- wc -l /work/log
   kubectl delete pod shared && kubectl apply -f shared.yaml
   kubectl exec shared -c reader -- wc -l /work/log
   ```
   `crictl` is the command-line tool for the container runtime; K3s bundles its own copy. After the stop, `RESTARTS` goes up to `1` and the line count keeps growing: the file survived the container restart. After you delete and recreate the pod, the count starts again near zero: the `emptyDir` died with the pod. If `crictl ps -q` prints nothing, the name filter missed it; run `sudo k3s crictl ps` and look for the writer.

4. **Cap an `emptyDir` and trip the limit.** Write a pod `cap` with a normal (disk-backed) `emptyDir` named `cache` with `sizeLimit: 16Mi`, mounted at `/cache`, running `sleep 3600`. Then write 32 MiB into it:
   ```bash
   kubectl apply -f cap.yaml
   kubectl exec cap -- dd if=/dev/zero of=/cache/big bs=1M count=32
   kubectl get pod cap -w
   ```
   The write itself succeeds; the kubelet checks usage periodically. Within about a minute you should see the pod go to `Error` or `Evicted`. Read why:
   ```bash
   kubectl describe pod cap | grep -iE 'evict|exceeds|Message'
   ```
   You should see something like `Usage of EmptyDir volume "cache" exceeds the limit "16Mi"`. (Press Ctrl+C to stop `-w`.) Exact status wording varies by version; the lesson is that `sizeLimit` is enforced by eviction, not by blocking the write. Now repeat with `emptyDir: {medium: Memory, sizeLimit: 16Mi}`. This time `dd` fails at once with `No space left on device`, because a RAM-backed volume is sized to the limit. Delete both pods when done.

5. **Build a projected volume.** First make something to project: a ConfigMap, a Secret, and a pod that also reads its own labels:
   ```bash
   kubectl create cm app-cfg --from-literal=colour=blue
   kubectl create secret generic app-sec --from-literal=token=s3cret
   ```
   Write a pod `info` (image `busybox:stable`, `sleep 3600`, label `app: demo`) with the `projected` volume from the reference at the end, mounted at `/etc/info`. Apply and list:
   ```bash
   kubectl apply -f info.yaml
   kubectl exec info -- ls /etc/info
   kubectl exec info -- cat /etc/info/labels
   ```
   You should see `colour`, `token` and `labels` files, and `app="demo"`. The pod knows its own label without calling the API. If the pod stays `ContainerCreating`, `kubectl describe pod info` will name a missing ConfigMap or Secret.

6. **Break it on purpose, two ways.** First, copy `shared.yaml` to `shared2.yaml`, rename the pod `shared2`, change the writer's `volumeMounts` name to `nope` (a volume that is not declared) and apply it:
   ```bash
   kubectl apply -f shared2.yaml
   ```
   ```text Expected error, roughly
   The Pod "shared2" is invalid: spec.containers[0].volumeMounts[0].name: Not found: "nope"
   ```
   The API server checks the YAML itself and rejects it before anything runs. Second, copy `cap.yaml` to `ghost.yaml`, rename the pod `ghost`, and change its volume (and the matching `volumeMounts` entry) to one named `cfg` that comes from a ConfigMap that does not exist (`configMap: {name: missing}`). This one is accepted, then stuck:
   ```bash
   kubectl apply -f ghost.yaml
   kubectl get pod ghost
   kubectl describe pod ghost | tail -n 8
   ```
   `ContainerCreating` forever, and an event like `MountVolume.SetUp failed for volume "cfg" : configmap "missing" not found`. This teaches the difference between "invalid YAML" (rejected at apply) and "valid YAML that refers to something missing" (accepted, stuck, explained in Events). Create the missing ConfigMap:
   ```bash
   kubectl create cm missing --from-literal=a=b
   ```
   The pod starts by itself within a minute.

7. **Clean up and commit.**
   ```bash
   kubectl delete pod --all
   cd ~/k8s-lab && git add phase-02-cka-core notes && git commit -m "feat(week-06): ephemeral volumes lab"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml shared.yaml
apiVersion: v1
kind: Pod
metadata:
  name: shared
spec:
  containers:
    - name: writer
      image: busybox:stable
      command: ["sh", "-c", "while true; do date >> /work/log; sleep 5; done"]
      volumeMounts: [{name: work, mountPath: /work}]
    - name: reader
      image: busybox:stable
      command: ["sh", "-c", "touch /work/log; tail -f /work/log"]
      volumeMounts: [{name: work, mountPath: /work}]
  volumes:
    - name: work
      emptyDir: {}
```
```yaml cap.yaml
apiVersion: v1
kind: Pod
metadata:
  name: cap
spec:
  containers:
    - name: c
      image: busybox:stable
      command: ["sleep", "3600"]
      volumeMounts: [{name: cache, mountPath: /cache}]
  volumes:
    - name: cache
      emptyDir:
        sizeLimit: 16Mi
```
```yaml info.yaml
apiVersion: v1
kind: Pod
metadata:
  name: info
  labels: {app: demo}
spec:
  containers:
    - name: c
      image: busybox:stable
      command: ["sleep", "3600"]
      volumeMounts: [{name: info, mountPath: /etc/info}]
  volumes:
    - name: info
      projected:
        sources:
          - configMap: {name: app-cfg}
          - secret: {name: app-sec}
          - downwardAPI:
              items:
                - path: labels
                  fieldRef: {fieldPath: metadata.labels}
```
:::

### Check yourself
:::details Which survives a container restart: the container filesystem or an `emptyDir`? Which survives the pod being deleted?
The `emptyDir` survives a container restart; the container's own filesystem does not. Neither survives the pod being deleted. Only a volume backed by something outside the pod, such as a claim, does.
:::

:::details Why is `hostPath` a bad choice for application data?
It ties the pod to one node's files (move the pod and the data is not there), and it gives the container access to the host's filesystem, which is a security risk. It suits system agents, not apps.
:::

:::details A memory-backed `emptyDir` counts against which limit?
The container's memory limit, because the data lives in RAM. Fill it and you can get the container OOM-killed, so always set a `sizeLimit` too.
:::

Docs: vols projected

Extra reading (optional): [Configure a Pod to Use a Volume for Storage](https://kubernetes.io/docs/tasks/configure-pod-container/configure-volume-storage/), about 10 minutes, a minimal `emptyDir` example to compare with yours.

## Day 2: PersistentVolumes by hand
Goal: Create a PersistentVolume yourself, bind a claim to it, and watch the reclaim policy decide what happens to the data.

:::note
**Outside reading needed today: none.** Everything is on this page. The optional official walk-through at the bottom is an extra.
:::

### Learn (25 min)

#### The problem
Yesterday's volumes died with the pod. A database needs storage that outlives any pod, and ideally one where the **person using it does not need to know where it physically is**. A developer writing a pod should be able to say "I need 5 GB that survives" without knowing whether that is an NFS share, a cloud disk or a folder on the node.

#### The analogy: lockers and rental requests
A storage building has lockers of different sizes. Each locker is a **PersistentVolume (PV)**: a real piece of storage, already provided by an administrator, that exists whether or not anyone is using it. When you need space you do not walk around opening lockers. You hand in a request form: "one locker, at least 500 MB, only one person with a key". That form is a **PersistentVolumeClaim (PVC)**. The building manager (a control-plane controller) finds a locker that satisfies the form and assigns it to you. From then on that locker belongs to your claim, and no one else's.

Where the analogy breaks: you asked for 500 MB but you get the whole 1 GB locker, and your claim then reports 1 GB. And a PV is not in a namespace (the building is shared), while a PVC is (the form belongs to your team's namespace).

#### How binding works
```text From request to mounted storage
 1. A PV exists:   1Gi, ReadWriteOnce, class "manual", backed by a folder
 2. You create a PVC:  500Mi, ReadWriteOnce, class "manual"
 3. The controller looks for a PV that is Available and:
       - has the same storageClassName
       - supports every access mode you asked for
       - is at least as big as the request
    ...and binds them one to one. The PV records which claim owns it (claimRef)
 4. A pod names the claim under volumes: persistentVolumeClaim: claimName: data
 5. The pod gets the folder from the PV mounted at the path you chose
```
To bind to a hand-made PV, give both the same `storageClassName`. Using `storageClassName: ""` on the claim means "I do not want a StorageClass; bind to a PV with no class" and opts out of automatic provisioning.

#### What happens when the claim goes away: the reclaim policy
`persistentVolumeReclaimPolicy` on the PV decides what happens to the locker contents when its claim is deleted:
- **`Retain`**: keep the volume and its data. The PV becomes **`Released`**. It is *not* handed to a new claim automatically, because it still remembers the old one (`claimRef`) and may hold someone's data. An administrator must clean it or clear the reference by hand.
- **`Delete`**: delete the backing storage along with the claim. This is what automatically created volumes usually use.
- (`Recycle` is old and deprecated.)

PV phases: `Available` (free), `Bound` (assigned), `Released` (claim gone, data still there), `Failed` (something went wrong).

#### The manifests, line by line
```yaml pv.yaml (annotated)
apiVersion: v1
kind: PersistentVolume
metadata:
  name: manual-1g                       # PVs have no namespace
spec:
  capacity:
    storage: 1Gi                        # how big the locker is
  accessModes: [ReadWriteOnce]          # one node may mount it read-write
  persistentVolumeReclaimPolicy: Retain # keep the data after the claim is deleted
  storageClassName: manual              # a label used to match claims; no such class object is needed
  hostPath:                             # the backing store: a folder on this node (lab use only)
    path: /srv/k8s-pv/manual-1g
    type: DirectoryOrCreate
```
```yaml pvc.yaml (annotated)
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: data                            # PVCs live in a namespace
spec:
  accessModes: [ReadWriteOnce]          # must be supported by the PV
  storageClassName: manual              # must equal the PV's class
  resources:
    requests:
      storage: 500Mi                    # at least this much
```
And the pod uses it like this:
```yaml pod using the claim (excerpt)
spec:
  containers:
    - name: c
      volumeMounts: [{name: store, mountPath: /data}]
  volumes:
    - name: store
      persistentVolumeClaim:
        claimName: data                 # the claim, not the PV
```

#### Words you just met
| Word | Meaning |
|---|---|
| PersistentVolume (PV) | A real piece of storage in the cluster; cluster-wide |
| PersistentVolumeClaim (PVC) | A namespaced request for storage |
| Binding | The one-to-one pairing of a claim with a PV |
| Reclaim policy | What to do with the data when the claim is deleted: `Retain` or `Delete` |
| `claimRef` | The note on a PV saying which claim owns it |
| `Released` | A PV whose claim was deleted but whose data still sits there |

### Do
1. **Create the backing folder, and let containers write to it.** Rocky runs SELinux in enforcing mode, which stops containers writing to a folder that has the wrong label. `chcon` gives the folder the label containers are allowed to use. (Skip this and the pod later says `Permission denied` when writing.)
   ```bash
   sudo mkdir -p /srv/k8s-pv/manual-1g
   sudo chcon -R -t container_file_t /srv/k8s-pv
   ls -Zd /srv/k8s-pv/manual-1g
   ```
   You should see `container_file_t` in the label column. (`chcon` changes are not permanent across a full file relabel; for a lab that is fine.) Now write `pv.yaml` from the annotated example and apply it:
   ```bash
   kubectl apply -f pv.yaml
   kubectl get pv manual-1g
   ```
   You should see:
   ```text Expected output, roughly
   NAME        CAPACITY   ACCESS MODES   RECLAIM POLICY   STATUS      CLAIM   STORAGECLASS   AGE
   manual-1g   1Gi        RWO            Retain           Available           manual         5s
   ```
   `Available` means it exists and nobody owns it. The CLAIM column is empty.

2. **Claim it.** Write `pvc.yaml` (500Mi, `ReadWriteOnce`, class `manual`) and apply:
   ```bash
   kubectl apply -f pvc.yaml
   kubectl get pv,pvc
   ```
   You should see both `Bound`, the PV's CLAIM column reading `st/data`, and the claim's CAPACITY reading `1Gi`, not 500Mi: you got the whole locker. If the claim stays `Pending`, compare the class, access mode and size with the PV, in that order.

3. **Use it from a pod, then delete the pod and the claim.** Generate a pod skeleton and add the volume (use the excerpt in the Learn section):
   ```bash
   kubectl run writer --image=busybox:stable $do -- sh -c 'echo kept >> /data/proof; sleep 3600' > writer.yaml
   # edit writer.yaml: add the volumeMounts entry under the container and the volumes block under spec
   kubectl apply -f writer.yaml && sleep 5
   kubectl get pod writer
   sudo cat /srv/k8s-pv/manual-1g/proof
   ```
   You should see `kept`: the file the pod wrote is on the host, in the PV's folder. (`>>` appends, so each run of this pod adds one more line.) If the pod is `Error` with `Permission denied` in `kubectl logs writer`, redo the `chcon` in step 1. Now remove the pod and the claim:
   ```bash
   kubectl delete pod writer && kubectl delete pvc data
   kubectl get pv manual-1g
   sudo cat /srv/k8s-pv/manual-1g/proof
   ```
   The PV now says `Released` (its CLAIM column still shows `st/data`), and the data is still on disk. That is `Retain` doing its job.

4. **Break it on purpose: re-create the claim.** Apply `pvc.yaml` again:
   ```bash
   kubectl apply -f pvc.yaml
   kubectl get pvc data
   kubectl describe pvc data | tail -n 6
   kubectl get pv manual-1g -o jsonpath='{.spec.claimRef}'; echo
   ```
   The claim stays `Pending`, even though a 1Gi PV is sitting there. The events may only complain that the StorageClass `manual` is not found, which is misleading. The real reason is on the PV: it is `Released` and its `claimRef` still points at the old claim (you will see the old claim's name and a `uid`). A new claim, even with the same name, has a different uid, so it does not match.

5. **Make the PV available again.** Remove the stale reference and watch the waiting claim bind and find the old data:
   ```bash
   kubectl patch pv manual-1g --type=json -p='[{"op":"remove","path":"/spec/claimRef"}]'
   kubectl get pv,pvc
   ```
   Within a few seconds the PV goes `Available` and then `Bound` to the new claim. Run your `writer.yaml` pod again and read the file:
   ```bash
   kubectl apply -f writer.yaml && sleep 5
   kubectl exec writer -- cat /data/proof
   ```
   You should see `kept` twice: the first line was written by the old pod through the old claim, the second by this one.
   In real life this "clear the claimRef" step is a deliberate administrator decision, because it hands someone else's leftover data to a new claim.

6. **Ask for something no PV can satisfy.** Create a second claim `big` asking for `ReadWriteMany` and `5Gi`, class `manual`, and read its events:
   ```bash
   kubectl get pvc big
   kubectl describe pvc big | tail -n 5
   ```
   It stays `Pending`. With no PV that satisfies it and no StorageClass able to make one, nothing will ever provision it. The event wording is something like `no persistent volumes available` or `storageclass ... not found`. Delete it:
   ```bash
   kubectl delete pvc big
   ```

7. **Clean up and commit.** Leave the PV for Day 4 if you like; delete the pod and claim:
   ```bash
   kubectl delete pod writer; kubectl delete pvc data
   cd ~/k8s-lab && git add phase-02-cka-core notes && git commit -m "feat(week-06): static PV and reclaim policy lab"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml pv.yaml
apiVersion: v1
kind: PersistentVolume
metadata:
  name: manual-1g
spec:
  capacity:
    storage: 1Gi
  accessModes: [ReadWriteOnce]
  persistentVolumeReclaimPolicy: Retain
  storageClassName: manual
  hostPath:
    path: /srv/k8s-pv/manual-1g
    type: DirectoryOrCreate
```
```yaml pvc.yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: data
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: manual
  resources:
    requests:
      storage: 500Mi
```
```yaml writer.yaml (complete)
apiVersion: v1
kind: Pod
metadata:
  name: writer
spec:
  containers:
    - name: writer
      image: busybox:stable
      command: ["sh", "-c", "echo kept >> /data/proof; sleep 3600"]
      volumeMounts: [{name: store, mountPath: /data}]
  volumes:
    - name: store
      persistentVolumeClaim:
        claimName: data
```
:::

### Check yourself
:::details A 500Mi claim bound to a 1Gi PV. How much storage does the claim report, and why?
It reports 1Gi. Binding gives the claim the whole PV, so the claim's capacity is the PV's capacity, not what it asked for.
:::

:::details Why does a `Released` PV not bind to a new claim on its own?
Its `claimRef` still points at the old claim, and it still holds that claim's data. The system will not hand leftover data to a stranger automatically. An administrator must clear the `claimRef` (or delete and recreate the PV) on purpose.
:::

:::details What happens to the data when a claim bound to a `Delete` PV is removed?
The PV and its backing storage are deleted too, so the data is gone. That is why dynamically provisioned volumes need care.
:::

Docs: pv pvpod

Extra reading (optional): [Configure a Pod to Use a PersistentVolume for Storage](https://kubernetes.io/docs/tutorials/configuration/configure-persistent-volume-storage/), about 20 minutes, the official hand-made PV and PVC walk-through.

## Day 3: StorageClasses and an NFS CSI driver
Goal: Understand dynamic provisioning, then give lab-k3s an NFS-backed StorageClass through a CSI driver.

:::note
**Outside reading needed today: one quick lookup on a website.** Step 4 installs the NFS CSI driver with Helm. The repository address is given on this page, but if `helm repo add` or the install fails, open the project page `github.com/kubernetes-csi/csi-driver-nfs` and check its install instructions for the current chart address and version, because these change. Everything else is on this page.
:::

### Learn (25 min)

#### The problem
Yesterday you made the PV by hand, then made a claim that matched it. That is like running a locker rental where an administrator must manually build a locker every time someone fills in a form. It does not scale. What you want is: "someone files a request, and a locker appears".

#### The analogy: a locker-building robot
A **StorageClass** is a menu entry for a robot: "class `nfs-csi`: robot type NFS, build lockers on this server". When a claim says `storageClassName: nfs-csi`, the robot builds a fitting PV automatically and binds it. That is **dynamic provisioning**. The administrator writes the menu once, and nobody builds lockers by hand again. Where the analogy breaks: the robot is a real program (a **provisioner**, here part of a CSI driver) running in your cluster, and it can fail like any program: if it is down or misconfigured, claims just sit `Pending`.

One class can be marked the **default** with the annotation `storageclass.kubernetes.io/is-default-class: "true"`. A claim that names no class gets the default one. On K3s that is `local-path`.

#### What CSI is
**CSI** (Container Storage Interface) is a standard plug socket between Kubernetes and storage systems. A vendor writes one CSI driver, and it works on any Kubernetes. A CSI driver normally has two parts:
- a **controller** (a Deployment): creates, deletes and sometimes resizes volumes;
- a **node** part (a DaemonSet, one pod per node): mounts the volume on whichever node the pod lands.

Once a driver is installed (step 4 below), this lists the drivers in the cluster:
```bash
kubectl get csidrivers
```

#### When is the volume created: `volumeBindingMode`
```text Two binding modes
 Immediate            create the volume as soon as the claim exists
                      (good for network storage: it is reachable from every node)
 WaitForFirstConsumer wait until a pod uses the claim, then create the volume
                      where that pod was scheduled
                      (needed for storage tied to one node, like local disks)
```
K3s's `local-path` uses `WaitForFirstConsumer`, which is why a `local-path` claim shows `Pending` until a pod mounts it. That is normal, not an error.

#### Why NFS
**NFS** is a network file system: a server shares a folder and many machines can mount it at once. That gives you `ReadWriteMany` storage (Day 4), which block disks and `local-path` cannot do. You will need it for shared data and, later, KubeVirt live migration.

#### A StorageClass, line by line
```yaml sc-nfs.yaml (annotated)
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: nfs-csi
provisioner: nfs.csi.k8s.io        # which driver builds the volumes
parameters:
  server: 192.168.1.50             # YOUR Rocky host's IP (from hostname -I)
  share: /srv/nfs/k3s              # the exported folder; one subfolder is made per volume
reclaimPolicy: Delete              # delete the subfolder when the claim is deleted
volumeBindingMode: Immediate       # provision as soon as a claim exists
allowVolumeExpansion: true         # allow claims to ask for more later (see Day 4)
mountOptions:
  - nfsvers=4.1                    # NFS protocol version to mount with
```

#### Words you just met
| Word | Meaning |
|---|---|
| StorageClass | A recipe naming a provisioner and its settings |
| Provisioner | The program that builds volumes when claims arrive |
| Dynamic provisioning | Volumes created on demand instead of by hand |
| CSI | The standard interface between Kubernetes and storage drivers |
| NFS | A network file system many machines can mount at once |
| `volumeBindingMode` | `Immediate` or `WaitForFirstConsumer`: when to build the volume |

### Do
1. **Look at what K3s already gives you.**
   ```bash
   kubectl get storageclass
   kubectl get sc local-path -o yaml
   ```
   You should see one class, roughly:
   ```text Expected output, roughly
   NAME                   PROVISIONER             RECLAIMPOLICY   VOLUMEBINDINGMODE      ALLOWVOLUMEEXPANSION
   local-path (default)   rancher.io/local-path   Delete          WaitForFirstConsumer   false
   ```
   Read it: the default class, the `Delete` reclaim policy, `WaitForFirstConsumer`, and no expansion.

2. **Set up the NFS export on the Rocky host.** This is the same setup as the [baseline](#baseline) page's "NFS export for lab-k3s" section. If you have already done it, skip to the checks. `no_root_squash` lets the CSI driver create a folder per volume:
   ```bash
   sudo dnf install -y nfs-utils
   sudo mkdir -p /srv/nfs/k3s
   HOST_IP=$(hostname -I | awk '{print $1}'); echo $HOST_IP
   echo "/srv/nfs/k3s ${HOST_IP}(rw,sync,no_subtree_check,no_root_squash)" | sudo tee /etc/exports.d/k3s.exports
   sudo systemctl enable --now nfs-server
   sudo exportfs -rav
   sudo firewall-cmd --permanent --add-service=nfs && sudo firewall-cmd --reload
   showmount -e $HOST_IP
   ```
   You should see `exporting 192.168.1.50:/srv/nfs/k3s` from `exportfs` and, from `showmount`, a line `/srv/nfs/k3s 192.168.1.50`. If `showmount` fails with `RPC: Program not registered`, the NFS service is not running. Check it:
   ```bash
   systemctl status nfs-server
   ```
   The IP in your export line must be the address the node mounts from (your host IP), or you will see `access denied` later.

3. **SELinux.** Containers writing to NFS mounts need a boolean turned on under SELinux on Red Hat family systems:
   ```bash
   getsebool virt_use_nfs
   sudo setsebool -P virt_use_nfs 1
   ```
   You should see `virt_use_nfs --> on` after the second command. If a pod later gets `Permission denied` writing to an NFS volume that mounted fine, this is the first suspect.

4. **Install the NFS CSI driver with Helm.**
   ```bash
   helm repo add csi-driver-nfs https://raw.githubusercontent.com/kubernetes-csi/csi-driver-nfs/master/charts
   helm repo update
   helm search repo csi-driver-nfs --versions | head -3
   helm install csi-driver-nfs csi-driver-nfs/csi-driver-nfs -n kube-system
   kubectl -n kube-system get pods -l app.kubernetes.io/instance=csi-driver-nfs
   kubectl get csidrivers
   ```
   The `helm search` line shows the current chart versions; Helm installs the newest by default. You should see something like a `csi-nfs-controller-...` pod and a `csi-nfs-node-...` pod, all `Running` after a minute or two, and a CSIDriver called `nfs.csi.k8s.io`. If the pods stay `Pending` or `ImagePullBackOff`, this tells you why:
   ```bash
   kubectl -n kube-system describe pod <name>
   ```
   If `helm` cannot reach the repository, use the project page named at the top for the current address.

5. **Write the StorageClass and claim from it.** Save the annotated class above as `sc-nfs.yaml` with your host's IP, apply it, then create a claim. Write the claim yourself (name `shared`, `ReadWriteMany`, class `nfs-csi`, `1Gi`); the reference is at the end of the day:
   ```bash
   kubectl apply -f sc-nfs.yaml
   kubectl apply -f shared-pvc.yaml
   kubectl get pvc shared
   kubectl get pv
   ls /srv/nfs/k3s/
   ```
   You should see the claim `Bound` straight away (no pod needed, because the mode is `Immediate`), a PV named like `pvc-5b0e...`, and a new folder of the same name under `/srv/nfs/k3s/`. That folder is your volume. If the claim stays `Pending`, read its events:
   ```bash
   kubectl describe pvc shared
   ```
   An `access denied by server` message means the export does not allow your client address.

6. **Compare binding modes.** Create a claim on `local-path` (no class named, so the default applies) and watch it:
   ```bash
   kubectl create -f - <<'EOF'
   apiVersion: v1
   kind: PersistentVolumeClaim
   metadata: {name: lp}
   spec:
     accessModes: [ReadWriteOnce]
     resources: {requests: {storage: 1Gi}}
   EOF
   kubectl get pvc lp
   ```
   It shows `Pending` with `waiting for first consumer to be created before binding` in the output of `kubectl describe pvc lp`. Nothing is wrong. `nfs-csi` bound at once; `local-path` waits for a pod. Delete it:
   ```bash
   kubectl delete pvc lp
   ```

7. **Break it on purpose, twice.** First a typo in the class name:
   ```bash
   kubectl create -f - <<'EOF'
   apiVersion: v1
   kind: PersistentVolumeClaim
   metadata: {name: typo}
   spec:
     accessModes: [ReadWriteMany]
     storageClassName: nfs-cs
     resources: {requests: {storage: 1Gi}}
   EOF
   kubectl describe pvc typo | tail -n 4
   ```
   It stays `Pending` forever, with an event like `storageclass.storage.k8s.io "nfs-cs" not found`. No robot exists for that menu entry, so nothing will ever build the volume. Delete it, then do the second break: stop the NFS server and make a real claim.
   ```bash
   kubectl delete pvc typo
   sudo systemctl stop nfs-server
   kubectl create -f - <<'EOF'
   apiVersion: v1
   kind: PersistentVolumeClaim
   metadata: {name: nofs}
   spec:
     accessModes: [ReadWriteMany]
     storageClassName: nfs-csi
     resources: {requests: {storage: 1Gi}}
   EOF
   sleep 20; kubectl describe pvc nofs | tail -n 6
   kubectl -n kube-system logs deploy/csi-nfs-controller -c nfs --tail=5
   ```
   Now the class exists but the robot cannot do its job: the claim stays `Pending`, with a `ProvisioningFailed` event that mentions a failed mount or connection (the wording varies). The driver's own log is where the underlying error lives, which is why you read it. Start the server again:
   ```bash
   sudo systemctl start nfs-server
   ```
   The claim binds on a later retry. Delete it afterwards.

8. **Commit.** Record the host setup in `infra/host-nfs.md` too, since week 11 needs the same export:
   ```bash
   cd ~/k8s-lab
   printf '# Host NFS setup\n\nExport line: /srv/nfs/k3s <host-ip>(rw,sync,no_subtree_check,no_root_squash)\nSELinux: sudo setsebool -P virt_use_nfs 1\n' > infra/host-nfs.md
   git add phase-02-cka-core infra notes && git commit -m "feat(week-06): nfs export and nfs-csi storageclass"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml sc-nfs.yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: nfs-csi
provisioner: nfs.csi.k8s.io
parameters:
  server: 192.168.1.50        # your Rocky host's IP
  share: /srv/nfs/k3s
reclaimPolicy: Delete
volumeBindingMode: Immediate
allowVolumeExpansion: true
mountOptions:
  - nfsvers=4.1
```
```yaml shared-pvc.yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: shared
spec:
  accessModes: [ReadWriteMany]
  storageClassName: nfs-csi
  resources:
    requests:
      storage: 1Gi
```
:::

### Check yourself
:::details Why does a `local-path` claim stay Pending until a pod uses it, while an `nfs-csi` claim binds immediately?
`local-path` uses `WaitForFirstConsumer`: the volume is tied to one node's disk, so it must wait to see which node the pod lands on. `nfs-csi` uses `Immediate`: NFS is reachable from every node, so the volume can be made at once.
:::

:::details Which part of a CSI driver runs on every node, and why?
The node component (a DaemonSet). It does the actual mounting of volumes on the node where a pod runs, which only that node can do. The controller part creates and deletes volumes and runs once.
:::

:::details How does a claim with no `storageClassName` pick a class?
It gets the class annotated `storageclass.kubernetes.io/is-default-class: "true"`. On K3s that is `local-path`.
:::

Docs: sc dynprov csinfs csi

## Day 4: Access modes and volume expansion
Goal: See ReadWriteOnce and ReadWriteMany behave differently in practice, and grow a volume while it's in use.

:::note
**Outside reading needed today: none.** Everything is on this page. Be aware that today's expansion experiment depends on your storage driver, and the page tells you how to read the result either way.
:::

### Learn (20 min)

#### The problem
Two questions come up as soon as storage is real. First: who is allowed to use this volume at the same time? A disk that two machines write to at once, without coordination, gets corrupted. Second: the disk is filling up and the app is still running. Can you make it bigger without losing data?

#### The analogy: a key, a shared whiteboard and a private locker
- A **single key** to a room (`ReadWriteOnce`, RWO): one *building* (node) can hold the key at a time. Everyone inside that building can use the room.
- A **shared whiteboard** in a hallway every building can reach (`ReadWriteMany`, RWX): many nodes read and write at once. The people writing must take care not to scribble over each other, which is the application's job, not Kubernetes's.
- A **personal locker** with one owner (`ReadWriteOncePod`, RWOP): exactly one pod in the whole cluster.

Where the analogy breaks: the mode is a statement about what the storage backend can do. Kubernetes uses it for matching claims to volumes and for scheduling. The real enforcement is up to the driver and the storage, and it differs between them.

#### The four modes
| Mode | Short | Meaning |
|---|---|---|
| `ReadWriteOnce` | RWO | Read-write by one **node** (several pods on that node can share it) |
| `ReadOnlyMany` | ROX | Read-only by many nodes |
| `ReadWriteMany` | RWX | Read-write by many nodes |
| `ReadWriteOncePod` | RWOP | Read-write by exactly one **pod** (CSI volumes only, and the driver must support it) |

RWO is per node, not per pod: on a one-node cluster, two pods can share an RWO volume. Which modes you can use depends on the backend. Block disks and `local-path` give RWO. NFS can give RWX.

#### Growing a volume
To make a claim bigger, edit `spec.resources.requests.storage` to a larger number. This only works when **all** of these are true:
1. The claim's StorageClass has `allowVolumeExpansion: true`.
2. The storage driver supports resizing.
3. The volume was dynamically provisioned (a PV you made by hand cannot be resized this way).
4. You are growing it. **Claims can never shrink.**

```text What a successful resize looks like on a driver that supports it
 1. You patch the claim: 1Gi -> 2Gi
 2. The controller part of the driver grows the volume   (claim condition: Resizing)
 3. The node part grows the filesystem when mounted      (condition: FileSystemResizePending)
 4. status.capacity on the claim changes to 2Gi
```
You can watch a claim with `kubectl get pvc -w` and read its events with `kubectl describe pvc`. The claim's `status.capacity` is the size really provisioned; `spec.resources.requests` is only what you asked for.

One honest warning about NFS: an NFS share has no per-folder size limit built in, and not every NFS driver implements resizing. So today you try the expansion and read the result carefully, whichever it is. The rules above are what the exam tests.

#### Words you just met
| Word | Meaning |
|---|---|
| RWO / ROX / RWX / RWOP | The four access modes above |
| `allowVolumeExpansion` | A StorageClass setting permitting claims to grow |
| `status.capacity` | The size the claim actually has |
| Multi-attach | A network disk mounted on two nodes at once, usually an error for RWO |

### Do
1. **Share one RWX volume between three pods.** Write `share.yaml`: a Deployment `share` with 3 replicas, each mounting the claim `shared` (RWX, from Day 3) at `/data` and appending its own hostname to `/data/who` every 10 seconds. The reference is at the end. Then:
   ```bash
   kubectl apply -f share.yaml
   kubectl get pods -l app=share -o wide
   sleep 30
   kubectl exec deploy/share -- sort /data/who | uniq -c
   ```
   You should see three pods `Running` and then a count per pod name:
   ```text Expected output, roughly
         3 share-6f7c9d8b5-4kq2z
         3 share-6f7c9d8b5-9xw7m
         3 share-6f7c9d8b5-tt5jd
   ```
   Every pod's lines appear, even though you only ran the command in one of them: all three share the same files. If a pod is stuck in `ContainerCreating`, `kubectl describe pod` shows the mount error (an NFS or SELinux problem, as in Day 3). If you only see one pod's name, the pods are not all using the same claim.

2. **RWO on one node.** Make a `local-path` claim `rwo` (RWO, 1Gi, no class so the default applies; the reference is at the end) and a 2-replica Deployment `rwo-demo` that mounts it (copy `share.yaml`, change the name, label, replicas and `claimName`). Apply both and look:
   ```bash
   kubectl apply -f rwo-pvc.yaml -f rwo-demo.yaml
   kubectl get pods -l app=rwo-demo -o wide
   ```
   You should see both pods `Running`, on the same node. RWO means one *node*, and you have only one, so both pods may share it. Write down in `notes/week-06.md` what would happen on lab-kubeadm with two workers: for `local-path` the volume is tied to one node, so the second pod could only run there; for a network disk the second pod, on another node, would be stuck with a `Multi-Attach` error.

3. **Try `ReadWriteOncePod`.** Create a claim `one` with `accessModes: [ReadWriteOncePod]` and class `nfs-csi`, then two pods that mount it:
   ```bash
   kubectl apply -f one-pvc.yaml
   kubectl get pvc one
   kubectl describe pvc one | tail -n 5
   ```
   Two outcomes are possible, and both teach something. Either the claim is rejected or stuck `Pending` because this driver does not support RWOP (read the event), or it binds and the second pod stays `Pending` with a message about the volume's access mode. Write down which happened. Delete everything from this step when done. Lesson: always check that your driver supports the mode you want.

4. **Try to expand a volume while it's in use.** Patch the `shared` claim from 1Gi to 2Gi and watch:
   ```bash
   kubectl patch pvc shared -p '{"spec":{"resources":{"requests":{"storage":"2Gi"}}}}'
   kubectl get pvc shared
   kubectl describe pvc shared | sed -n '/Conditions/,/Events/p'
   kubectl describe pvc shared | tail -n 6
   ```
   Read the result with care:
   - If CAPACITY becomes `2Gi`, the driver supports expansion. Check that the pods are still running and the data in `/data/who` is intact.
   - If CAPACITY stays `1Gi` and the claim shows a `Resizing` or similar condition or event that never finishes, the driver accepted your request (the class allows it) but cannot actually grow the volume. NFS drivers often cannot, since NFS has no per-volume quota. That is not a mistake in your YAML.
   - If the patch is rejected with a `Forbidden` message, read it: it names the rule you broke.

   Either way you have now done the exam steps: check the class allows expansion, edit the claim's request upwards, and read the claim's status and events. Write the outcome in your notes.

5. **Break it on purpose: two forbidden changes.** First try to expand the `local-path` claim, then try to shrink `shared`:
   ```bash
   kubectl patch pvc rwo -p '{"spec":{"resources":{"requests":{"storage":"2Gi"}}}}'
   kubectl patch pvc shared -p '{"spec":{"resources":{"requests":{"storage":"500Mi"}}}}'
   ```
   The first should be rejected, with an error roughly like `only dynamically provisioned pvc can be resized and the storageclass that provisions the pvc must support resize`: the `local-path` class has `allowVolumeExpansion: false`. The second is rejected with `spec.resources.requests.storage: Forbidden: field can not be less than previous value`: claims never shrink. This teaches you where to look first when an expansion fails: the class setting, then the driver.

6. **Clean up and commit.**
   ```bash
   kubectl delete deploy share rwo-demo
   kubectl delete pvc rwo one --ignore-not-found
   cd ~/k8s-lab && git add phase-02-cka-core notes && git commit -m "feat(week-06): access modes and expansion lab"
   ```
   Keep the `shared` claim for the weekend drills.

:::details Stuck? Reference solution (write yours first)
```yaml share.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: share
spec:
  replicas: 3
  selector:
    matchLabels: {app: share}
  template:
    metadata:
      labels: {app: share}
    spec:
      containers:
        - name: app
          image: busybox:stable
          command: ["sh", "-c", "while true; do hostname >> /data/who; sleep 10; done"]
          volumeMounts: [{name: data, mountPath: /data}]
      volumes:
        - name: data
          persistentVolumeClaim:
            claimName: shared
```
```yaml rwo and one claims
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: rwo}
spec:
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 1Gi}}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: one}
spec:
  accessModes: [ReadWriteOncePod]
  storageClassName: nfs-csi
  resources: {requests: {storage: 1Gi}}
```
:::

### Check yourself
:::details Can two pods share an RWO volume? Under what condition?
Yes, if they run on the same node. RWO limits the volume to one node at a time, not to one pod. If you want exactly one pod, use `ReadWriteOncePod`.
:::

:::details What conditions must be true for `kubectl patch pvc` to grow a volume?
The StorageClass must have `allowVolumeExpansion: true`, the driver must support resizing, the volume must be dynamically provisioned, and you must be increasing the size (claims cannot shrink).
:::

:::details Which access mode would KubeVirt live migration need, and why?
`ReadWriteMany`. During a live migration the VM's disk must be reachable from both the source and destination nodes at the same moment, which RWO does not allow.
:::

Docs: pv expand

## Day 5: StatefulSets and per-pod storage
Goal: Run a StatefulSet with a volume per replica and stable names, and know what happens to its claims when you scale or delete it.

:::note
**Outside reading needed today: none.** Everything is on this page. The optional StatefulSet tutorial at the bottom is an extra.
:::

### Learn (20 min)

#### The problem
A Deployment treats its pods like interchangeable workers: names are random, any pod can be replaced by any other, and all of them share the same template. That suits a web server. It does not suit a database cluster, where "replica 0" is the main copy, "replica 1" is a follower, each has its **own** disk, and the others need to find each one **by name**. If pod 1 dies, its replacement must be pod 1 again, with pod 1's disk.

#### The analogy: assigned desks with personal lockers
A Deployment is hot-desking: sit anywhere, no one cares who. A **StatefulSet** is assigned desks: desk 0, desk 1, desk 2, each with its own named locker and its own phone extension. If the person at desk 1 goes home sick, their replacement sits at desk 1, uses locker 1 and answers extension 1. Where the analogy breaks: the StatefulSet gives each desk its own locker, but it does **not** copy files between lockers. If your database needs replicas to share data, the database software (PostgreSQL replication, for example) has to do that.

#### What a StatefulSet gives you
```text StatefulSet "db" with 3 replicas and a claim template "data"
 Pod names (fixed):        db-0         db-1         db-2
 Own claims (one each):    data-db-0    data-db-1    data-db-2
 DNS names (through a      db-0.db      db-1.db      db-2.db
  headless Service "db"):  (full form: db-0.db.st.svc.cluster.local)
 Start order:              0, then 1, then 2   (each must be Ready before the next)
 Stop order:               2, then 1, then 0
```
Three pieces make this work:
- **Stable names.** Pods are numbered, not random, and keep their name when replaced.
- **A headless Service** (week 5: `clusterIP: None`) named in `serviceName`. It gives each pod its own DNS entry, so `db-0.db` always finds pod 0.
- **`volumeClaimTemplates`.** A template the StatefulSet uses to stamp out one PVC per pod, named `<template>-<pod>`. A replacement `db-1` re-attaches to `data-db-1`.

By default the claims are **kept** when you scale down or delete the StatefulSet, so data is not lost by accident. `persistentVolumeClaimRetentionPolicy` lets you choose to delete them (`whenDeleted`, `whenScaled`).

Pods start one at a time in order. You can switch that off with `podManagementPolicy: Parallel`.

#### A StatefulSet, line by line
```yaml sts.yaml (annotated)
apiVersion: v1
kind: Service
metadata:
  name: db                      # the headless Service that gives pods DNS names
spec:
  clusterIP: None
  selector: {app: db}
  ports:
    - port: 80
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: db
spec:
  serviceName: db               # must name the headless Service above
  replicas: 3
  selector:
    matchLabels: {app: db}
  template:                     # the pod template, as in a Deployment
    metadata:
      labels: {app: db}
    spec:
      containers:
        - name: web
          image: nginx:stable
          volumeMounts:
            - name: data                         # refers to the claim template below
              mountPath: /usr/share/nginx/html
  volumeClaimTemplates:         # one PVC per pod is made from this
    - metadata:
        name: data              # claim names become data-db-0, data-db-1, ...
      spec:
        accessModes: [ReadWriteOnce]
        storageClassName: local-path
        resources:
          requests:
            storage: 1Gi
```

#### Words you just met
| Word | Meaning |
|---|---|
| StatefulSet | A controller that gives each pod a fixed name, DNS entry and its own storage |
| `volumeClaimTemplates` | The recipe for the per-pod claims |
| Ordinal | The number in a pod's name (`0`, `1`, `2`) |
| `serviceName` | The headless Service that gives the pods DNS names |
| Retention policy | Whether the claims are deleted when you scale down or delete the set |

### Do
1. **Write `sts.yaml` and watch the ordered start.** Use the annotated file above (type it rather than copy it). Apply and watch:
   ```bash
   kubectl apply -f sts.yaml
   kubectl get pods -l app=db -w
   ```
   You should see `db-0` become `Running` before `db-1` appears, and `db-1` before `db-2`:
   ```text Expected output, roughly
   NAME   READY   STATUS              RESTARTS   AGE
   db-0   0/1     ContainerCreating   0          2s
   db-0   1/1     Running             0          6s
   db-1   0/1     Pending             0          0s
   db-1   1/1     Running             0          6s
   db-2   0/1     Pending             0          0s
   ...
   ```
   Press Ctrl+C when all three are running. Then look at the claims:
   ```bash
   kubectl get pvc
   ```
   You should see `data-db-0`, `data-db-1`, `data-db-2`, all `Bound` to `local-path` volumes. If a pod is stuck `Pending`, `kubectl describe pod db-1` names the reason (the previous pod not being Ready is the usual one):
   ```bash
   kubectl describe pod db-1
   ```

2. **Give each pod its own content and reach each by its stable name.** nginx serves an empty folder (the volume hides its default page), so each pod needs a page first:
   ```bash
   for i in 0 1 2; do kubectl exec db-$i -- sh -c "echo db-$i > /usr/share/nginx/html/index.html"; done
   kubectl run t --rm -it --image=busybox:stable --restart=Never -- \
     sh -c 'for i in 0 1 2; do wget -qO- db-$i.db; done'
   ```
   You should see `db-0`, `db-1`, `db-2` on separate lines. Each name reaches a specific pod, which a normal Service cannot do. If you see `bad address`, DNS did not find the name: check that `serviceName` matches the headless Service name and that the pods are Ready.

3. **Delete `db-1` and see it come back as itself.**
   ```bash
   kubectl delete pod db-1
   kubectl get pods -l app=db -w
   kubectl exec db-1 -- cat /usr/share/nginx/html/index.html
   ```
   After a few seconds a new `db-1` appears (same name, a new IP) and prints `db-1`: same name, same data, because it re-attached to `data-db-1`. Press Ctrl+C on the watch.

4. **Scale down and back up.**
   ```bash
   kubectl scale sts db --replicas=1
   kubectl get pods -l app=db
   kubectl get pvc
   kubectl scale sts db --replicas=3
   kubectl exec db-2 -- cat /usr/share/nginx/html/index.html
   ```
   Pods stop in reverse order (`db-2` first, then `db-1`), but all three claims remain, and `db-2` returns with its data. That is the default protection: scaling down never deletes storage.

5. **Break it on purpose: delete the whole StatefulSet.**
   ```bash
   kubectl delete -f sts.yaml
   kubectl get pods; kubectl get pvc
   kubectl apply -f sts.yaml
   kubectl exec db-0 -- cat /usr/share/nginx/html/index.html
   ```
   The pods and the Service vanish, but the three claims survive. After you re-apply, the new pods re-attach to their old claims and `db-0` still has its page. This shows both the safety and the cost: nothing is lost by accident, but unused claims pile up until you remove them yourself.

6. **Now let the claims go with the set.** Add this under `spec:` in `sts.yaml` (same indentation as `replicas`), apply, then delete the StatefulSet again:
   ```yaml
     persistentVolumeClaimRetentionPolicy:
       whenDeleted: Delete
       whenScaled: Retain
   ```
   ```bash
   kubectl apply -f sts.yaml
   kubectl delete -f sts.yaml
   sleep 10; kubectl get pvc
   ```
   You should see only `shared`, the claim you kept from Day 4: the `data-db-*` claims were removed together with the StatefulSet, and since the class reclaim policy is `Delete`, the data is gone too. Use this only for data you can recreate. If the claims are still listed, the policy was not applied before the delete: apply it, wait a few seconds, and delete again; if they remain, remove them by hand:
   ```bash
   kubectl delete pvc data-db-0 data-db-1 data-db-2
   ```

7. **Commit.**
   ```bash
   cd ~/k8s-lab && git add phase-02-cka-core notes && git commit -m "feat(week-06): statefulset with volumeClaimTemplates"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml sts.yaml
apiVersion: v1
kind: Service
metadata:
  name: db
spec:
  clusterIP: None
  selector: {app: db}
  ports:
    - port: 80
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: db
spec:
  serviceName: db
  replicas: 3
  selector:
    matchLabels: {app: db}
  template:
    metadata:
      labels: {app: db}
    spec:
      containers:
        - name: web
          image: nginx:stable
          volumeMounts:
            - name: data
              mountPath: /usr/share/nginx/html
  volumeClaimTemplates:
    - metadata:
        name: data
      spec:
        accessModes: [ReadWriteOnce]
        storageClassName: local-path
        resources:
          requests:
            storage: 1Gi
```
:::

### Check yourself
:::details What is the PVC name for replica 2 of StatefulSet `db` with a template called `data`?
`data-db-2`: the template name, then the StatefulSet name, then the ordinal.
:::

:::details Why does deleting a StatefulSet not delete its claims by default?
So data is not lost by accident. Databases are exactly the kind of thing you would hate to lose to a mistyped command. You can opt in to deletion with `persistentVolumeClaimRetentionPolicy`.
:::

:::details Does a StatefulSet replicate data between its pods?
No. It only gives each pod a stable name and its own volume. The application (for example PostgreSQL's replication) has to copy data between replicas.
:::

Docs: sts stsbasics

Extra reading (optional): [StatefulSet Basics](https://kubernetes.io/docs/tutorials/stateful-application/basic-stateful-set/), about 25 minutes, a guided tour of ordered creation, stable names and per-pod storage.

## Day 6 (weekend): Timed storage drills and the week 1 database, done properly
Goal: Do storage tasks against the clock, then move your week 1 database onto a StatefulSet and commit it as an app. Allow about 3 hours.

:::note
**Outside reading needed today: none.** For the timed drills, open kubernetes.io/docs in a browser tab, as you would in the exam. The worked answers are on this page, and the page names where in the docs each example lives.
:::

### Learn (10 min)

#### Why storage tasks feel slow
Most Kubernetes objects have a `kubectl create` shortcut that writes the YAML for you. **PersistentVolume, PersistentVolumeClaim and StorageClass do not.** (Nor does NetworkPolicy.) In the exam you open the docs, copy the example, and trim it. So the skill today is not memorising YAML. It is knowing which page holds which example:

| You need | Docs page and section |
|---|---|
| A PV with `hostPath` | "Persistent Volumes", the PersistentVolume example, or "Configure a Pod to Use a PersistentVolume for Storage" |
| A claim, and a pod using it | "Persistent Volumes", "Claims As Volumes" |
| A StorageClass | "Storage Classes" |
| Expanding a claim | "Persistent Volumes", "Expanding Persistent Volumes Claims" |

#### The three-step method for every storage task
1. **Build**, in the order the dependencies run: class, then PV (if by hand), then claim, then pod.
2. **Verify from inside a pod**: write a file, delete the pod, start a new one and read the file back. "The claim says Bound" is only half a proof.
3. **If a claim is Pending**, work through this checklist:
```text Why is my claim Pending?
 kubectl describe pvc <name>   -> read the Events (class missing? provisioner error?)
 kubectl get pv                -> is there a PV with the same class, enough size and the right mode?
                                  is it Released (stale claimRef)?
 kubectl get sc                -> does the class exist? is its binding mode WaitForFirstConsumer
                                  (then Pending until a pod uses the claim is normal)?
```
Then fix the smallest thing. Note a claim's `spec` is mostly immutable, so a wrong access mode means deleting and re-creating the claim.

### Do
1. **Timed drills.** Docs only, a fresh namespace each (drill 2 stays in drill 1's namespace, because it uses that claim), a timer for each. Write your answer first, then compare with the worked answers at the end. Make a fresh namespace for a drill like this (change `d1` each time):
   ```bash
   kubectl create ns d1 && kubectl config set-context --current --namespace=d1
   ```
   - Drill 1 (6 min): Create a PV `pv-log` of 2Gi, `ReadWriteMany`, `Retain`, hostPath `/srv/k8s-pv/log`, class `manual`, and a claim `pvc-log` of 1Gi that binds to it. (Create the folder and label it with `chcon` as on Day 2.)
   - Drill 2 (4 min): Mount `pvc-log` at `/var/log/app` in a pod `logger` and prove a file written there reaches the host directory.
   - Drill 3 (6 min): Create a StorageClass `fast-local` using the `rancher.io/local-path` provisioner with `WaitForFirstConsumer` and `Retain`, and make it the default class instead of `local-path`.
   - Drill 4 (3 min): Expand a claim on the `nfs-csi` class from 1Gi to 3Gi and show the claim's status. (As on Day 4, whether the capacity really changes depends on the driver. Do the steps and report what you see.)
   - Drill 5 (5 min): A claim is Pending. Find out why and fix it. Set one up yourself first: a PV `pv-x` (1Gi, `ReadWriteOnce`, class `manual`, hostPath `/srv/k8s-pv/x`) and a claim `stuck` asking for 500Mi of `ReadWriteMany` in class `manual`. (`pv-log` is already bound, so `pv-x` is the only candidate and it cannot satisfy the mode.)

2. **Undo drill 3 before you go on.** Restore `local-path` as the only default now, because the database in step 3 takes the default class, and check:
   ```bash
   kubectl patch sc local-path -p '{"metadata":{"annotations":{"storageclass.kubernetes.io/is-default-class":"true"}}}'
   kubectl delete sc fast-local
   kubectl get sc
   ```
   You should see `(default)` next to `local-path` only. K3s may re-apply its own default annotation when the K3s service restarts, so check before you rely on it:
   ```bash
   kubectl get sc
   ```

3. **Put the week 1 database into the app structure, as a StatefulSet.** In week 1 you ran PostgreSQL as a Deployment with `Recreate`. A StatefulSet is the better home: stable name, its own claim per replica, and no tricks needed to avoid two copies writing at once. Build this layout in the repo:
   ```text Folder layout
   apps/db/
     base/
       kustomization.yaml      # lists the two files below
       service.yaml            # headless Service "db" on 5432
       statefulset.yaml        # StatefulSet "db" with volumeClaimTemplates
     overlays/
       lab-k3s/
         kustomization.yaml    # points at ../../base and sets the namespace
   ```
   The password comes from a Secret named `db-secret`, created with `kubectl` and **never committed**. Write the files yourself from Day 5's pattern, using the reference at the end for the Postgres settings (it keeps the `PGDATA` subfolder trick from week 1). Then:
   ```bash
   cd ~/k8s-lab
   kubectl create ns db
   kubectl -n db create secret generic db-secret --from-literal=POSTGRES_PASSWORD=change-me
   kubectl kustomize apps/db/overlays/lab-k3s | head -n 20
   kubectl apply -k apps/db/overlays/lab-k3s
   kubectl -n db rollout status sts/db
   ```
   `kubectl kustomize` prints the finished YAML without applying it, so you can check it first. You should end with `partitioned roll out complete: 1 new pods have been updated` (or similar). Then check the pod and its claim:
   ```bash
   kubectl -n db get pods,pvc
   ```
   You should see `db-0` `1/1 Running` and `data-db-0` `Bound`. If `db-0` is `CrashLoopBackOff`, read its log:
   ```bash
   kubectl -n db logs db-0
   ```
   A missing Secret or a `PGDATA` problem are the usual causes.

4. **Prove the data survives.** Create a table and a row, delete the pod, and read the row from the replacement:
   ```bash
   kubectl -n db exec db-0 -- psql -U postgres -c "create table notes (id int, txt text); insert into notes values (1, 'still here');"
   kubectl -n db delete pod db-0
   kubectl -n db rollout status sts/db
   kubectl -n db exec db-0 -- psql -U postgres -c "select * from notes;"
   ```
   You should see `INSERT 0 1` and then, after the new pod is up, a table with `1 | still here`. If the table is gone, the data directory is not on the volume: check the `volumeMounts` path and `PGDATA`.

5. **Write the drills into the repo.** Tasks go in `drills/storage/` (one file each, in the same format as your earlier drill files) and your solutions in `drills/solutions/storage/`. Add a break/fix scenario for next week: `drills/breakfix/04-released-pv.md` (a PV is `Released` and a new claim stays Pending; the fixer must find the stale `claimRef`). Fix last week's scenario from memory first.

6. **Clean up.** End the week with the lab in a known state: leftover claims, PVs and the pods using them skew later storage labs (week 7's PV drill also uses class `manual`, and its claim could bind to a PV left over from this week). Delete the practice and drill namespaces (and any namespace last week's break/fix `Setup` made), then the hand-made PVs, which have no namespace and, with `Retain`, kept their folders on the host:
   ```bash
   kubectl delete ns st d1 d2 d3 d4 d5 --ignore-not-found
   kubectl delete pv manual-1g pv-log pv-x --ignore-not-found
   sudo rm -rf /srv/k8s-pv/manual-1g /srv/k8s-pv/log /srv/k8s-pv/x
   kubectl config set-context --current --namespace=default
   kubectl get pv,pvc -A
   ```
   You should see the claim `data-db-0` in `db` and its volume, and nothing from `st` or the drills (the NFS volume behind `shared` can take a few seconds to go). What stays, and why:
   - `db`, with its StatefulSet, claim and `db-secret`: Argo CD adopts it in week 27.
   - The `nfs-csi` class and the NFS CSI driver: week 7 (task 17) uses `nfs-csi`.
   - The `/srv/k8s-pv` folder itself: week 7 (task 16) makes a new PV under it.

   Week 1's own database (the `db` Deployment, the `db-data` claim and `db-secret` in `default`) should already be gone: week 1 Day 5 deleted the first two, and the week 2 gate wiped the cluster. This makes sure, so the StatefulSet in `db` is the only copy:
   ```bash
   kubectl -n default delete deploy/db pvc/db-data secret/db-secret --ignore-not-found
   ```

7. **Write `notes/week-06.md`, commit, push and merge.**
   ```bash
   cd ~/k8s-lab
   git add . && git commit -m "feat(week-06): db as statefulset; drill: storage tasks" && git push -u origin phase-02/week-06-storage
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```
   If `gh` is not set up, open the pull request on the GitHub website instead, merge it there, and run the last line locally. Make sure `apps/db` contains no Secret before you push.

:::details Worked answers for the timed drills
```yaml drill 1: pv and claim
apiVersion: v1
kind: PersistentVolume
metadata: {name: pv-log}
spec:
  capacity: {storage: 2Gi}
  accessModes: [ReadWriteMany]
  persistentVolumeReclaimPolicy: Retain
  storageClassName: manual
  hostPath: {path: /srv/k8s-pv/log, type: DirectoryOrCreate}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: pvc-log}
spec:
  accessModes: [ReadWriteMany]
  storageClassName: manual
  resources: {requests: {storage: 1Gi}}
```
```yaml drill 2: pod
apiVersion: v1
kind: Pod
metadata: {name: logger}
spec:
  containers:
    - name: c
      image: busybox:stable
      command: ["sleep", "3600"]
      volumeMounts: [{name: logs, mountPath: /var/log/app}]
  volumes:
    - name: logs
      persistentVolumeClaim: {claimName: pvc-log}
```
Then prove the file reaches the host:
```bash
kubectl exec logger -- sh -c 'echo hi > /var/log/app/x'
sudo cat /srv/k8s-pv/log/x
```
```yaml drill 3: fast-local as the default
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: fast-local
  annotations:
    storageclass.kubernetes.io/is-default-class: "true"
provisioner: rancher.io/local-path
reclaimPolicy: Retain
volumeBindingMode: WaitForFirstConsumer
```
```bash
# only one default class at a time: switch the old one off
kubectl patch sc local-path -p '{"metadata":{"annotations":{"storageclass.kubernetes.io/is-default-class":"false"}}}'
kubectl get sc       # (default) only on fast-local

# drill 4: expansion (class must allow it; the driver must be able to do it)
kubectl -n st patch pvc shared -p '{"spec":{"resources":{"requests":{"storage":"3Gi"}}}}'
kubectl -n st get pvc shared; kubectl -n st describe pvc shared | tail -n 6

# drill 5: why is it Pending?
kubectl describe pvc stuck | tail -n 5     # no persistent volumes available for this claim
kubectl get pv pv-x                        # offers RWO only; the claim wants RWX
# claim specs can't be edited for this: delete the claim and re-create it with ReadWriteOnce
```
In drill 5 the cause is a mismatch between the claim and every available PV (here the access mode); the same method finds a class, size or `Released` problem. Verify the fix by running this and checking the claim shows `Bound`:

```bash
kubectl get pvc
```
:::

:::details Reference for apps/db (write yours first)
```yaml apps/db/base/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - service.yaml
  - statefulset.yaml
```
```yaml apps/db/base/service.yaml
apiVersion: v1
kind: Service
metadata:
  name: db
spec:
  clusterIP: None
  selector: {app: db}
  ports:
    - {name: pg, port: 5432}
```
```yaml apps/db/base/statefulset.yaml
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: db
spec:
  serviceName: db
  replicas: 1
  selector:
    matchLabels: {app: db}
  template:
    metadata:
      labels: {app: db}
    spec:
      containers:
        - name: postgres
          image: docker.io/library/postgres:17
          envFrom: [{secretRef: {name: db-secret}}]    # POSTGRES_PASSWORD comes from the Secret
          env: [{name: PGDATA, value: /var/lib/postgresql/data/pgdata}]
          ports: [{containerPort: 5432, name: pg}]
          readinessProbe:
            exec: {command: ["pg_isready", "-U", "postgres"]}
            periodSeconds: 5
          volumeMounts: [{name: data, mountPath: /var/lib/postgresql/data}]
  volumeClaimTemplates:
    - metadata: {name: data}
      spec:
        accessModes: [ReadWriteOnce]
        resources: {requests: {storage: 2Gi}}
```
```yaml apps/db/overlays/lab-k3s/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: db
resources:
  - ../../base
```
The claim names no `storageClassName`, so it gets the default class (`local-path`). That is why restoring the default in step 2 matters.
:::

### Check yourself
:::details Which three storage objects have no `kubectl create` generator?
PersistentVolume, PersistentVolumeClaim and StorageClass. (NetworkPolicy has none either.) You copy their examples from the docs and trim them.
:::

:::details Two StorageClasses are marked default. What happens to a claim with no class?
On current Kubernetes versions the most recently created default class is used (older versions rejected such claims). Either way, two defaults is a mistake: keep exactly one.
:::

:::details Why is a StatefulSet a better home for your database than week 1's Deployment, and what risk remains?
It gives the database a stable name, its own claim per replica that survives restarts, and ordered starts, without needing a special `Recreate` strategy. The risk that remains is that `local-path` data sits on one node's disk with no copy anywhere, and the StatefulSet does not replicate data between replicas. Back it up.
:::

Docs: pv sc sts
