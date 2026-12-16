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
K3s's `local-path` class is fine for one node but can't share or grow a volume. Midweek you'll add an NFS export on the Rocky host and the NFS CSI driver, which gives lab-k3s a second StorageClass with ReadWriteMany and expansion. You'll reuse the same NFS server for lab-kubeadm in week 11 and for live migration in week 26.

### Every week in phase 2
- Do the labs on lab-k3s and commit the manifests under `phase-02-cka-core/week-06/`.
- Practise with only the kubernetes.io docs open.
- Fix last week's break/fix scenario from `drills/` without notes, then add a new one.

## Day 1: Volumes inside a pod
Goal: Use the ephemeral volume types confidently, and know which data survives which event.

### Learn (20 min)
- A container's own filesystem disappears when the container restarts. A volume is declared at pod level (`spec.volumes`) and mounted into containers (`volumeMounts`), so it outlives container restarts and can be shared between containers in the pod.
- `emptyDir` is created empty when the pod starts on a node and deleted when the pod is removed. `medium: Memory` puts it in RAM (it counts against the memory limit), and `sizeLimit` caps it.
- `hostPath` mounts a path from the node. It ties the pod to that node's files, is a security risk, and is mostly for system agents and static pods. kubeadm's control plane uses it for certificates and etcd data.
- `configMap`, `secret`, `downwardAPI` and `projected` volumes present API data as files. `projected` combines several sources in one directory.
- The persistent kind is `persistentVolumeClaim`: the pod names a claim, and storage outlives the pod entirely.
- **How to learn this:**
  - **Anchor:** Pod-level volumes outlive containers; only a claim outlives the pod ([volumes](https://kubernetes.io/docs/concepts/storage/volumes/#emptydir)).
  - **Break it:** Kill a container and then delete a pod, with an `emptyDir` and with a claim, and see which data remains.
  - **Recall:** Make a table of volume types against what survives a container restart, a pod delete and a node loss.
  - **Log in `notes/mistakes.md`:** Any data you lost and which volume type it was on.
  - **Next:** Day 2 builds the persistent kind by hand.
- **Tutorial (optional):** [Configure a Pod to Use a Volume for Storage](https://kubernetes.io/docs/tasks/configure-pod-container/configure-volume-storage/). Go to: Configure a volume for a Pod. Why: a minimal emptyDir example to compare with the volume types you build. About 10 min.

### Do
1. Start the branch and folder:
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-02/week-06-storage
   mkdir -p phase-02-cka-core/week-06 && cd $_
   kubectl create ns st && kubectl config set-context --current --namespace=st
   ```
2. Write `shared.yaml`: a pod `shared` with two busybox containers sharing an `emptyDir` named `work`. The `writer` appends the date to `/work/log` every 5 seconds; the `reader` runs `tail -f /work/log`. Apply it and check `kubectl logs shared -c reader`.
3. Prove what survives a container restart but not a pod restart:
   ```bash
   # stop the writer container from the host; the kubelet restarts it in place
   sudo k3s crictl stop $(sudo k3s crictl ps --name writer -q)
   kubectl get pod shared                            # RESTARTS goes up, file stays
   kubectl exec shared -c reader -- wc -l /work/log
   kubectl delete pod shared && kubectl apply -f shared.yaml
   kubectl exec shared -c reader -- wc -l /work/log  # starts again from empty
   ```
4. Add a memory-backed `emptyDir` with `sizeLimit: 16Mi` to a new pod and fill it past the limit with `dd if=/dev/zero of=/cache/big bs=1M count=32`. Watch the kubelet evict the pod and read why in `kubectl describe pod`.
5. Write a pod with a `projected` volume that combines a ConfigMap, a Secret and the pod's own labels (`downwardAPI`) under `/etc/info`, and list the files.
6. Break it on purpose: mount a volume name that isn't declared in `spec.volumes`. Read the validation error you get at apply time, and compare it with a pod that references a missing ConfigMap (that one is accepted, then stuck in `ContainerCreating`).
7. Commit: `git add . && git commit -m "feat: ephemeral volumes lab"`.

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
```yaml projected volume (pod spec excerpt)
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
- Which survives a container restart: the container filesystem or an `emptyDir`? Which survives the pod being deleted?
- Why is `hostPath` a bad choice for application data?
- A memory-backed `emptyDir` counts against which limit?

Docs: vols projected

## Day 2: PersistentVolumes by hand
Goal: Create a PersistentVolume yourself, bind a claim to it, and watch the reclaim policy decide what happens to the data.

### Learn (25 min)
- A PersistentVolume (PV) is a piece of storage in the cluster: cluster-scoped, with a capacity, access modes, a reclaim policy and a backend. A PersistentVolumeClaim (PVC) is a namespaced request for storage. The control plane binds a claim to a PV that satisfies it, one to one.
- Binding matches `storageClassName`, access modes, capacity (the PV must be at least as big) and any `selector`. To bind to a hand-made PV, set the same `storageClassName` on both, or `""` on both to opt out of dynamic provisioning.
- PV phases: `Available`, `Bound`, `Released` (claim deleted, data still there), `Failed`. A `Released` PV is not reused automatically: its `claimRef` still points at the old claim.
- Reclaim policies: `Retain` keeps the volume and data for an admin to deal with; `Delete` removes the backing storage with the claim. (`Recycle` is deprecated.)
- **How to learn this:**
  - **Anchor:** A PV is cluster storage, a PVC is a request, and binding is one to one by class, size and mode ([reclaiming](https://kubernetes.io/docs/concepts/storage/persistent-volumes/#reclaiming)).
  - **Break it:** Delete a bound claim and watch the PV go `Released`, then clear its `claimRef` to reuse it. Mismatch the `storageClassName` and read why it stays Pending.
  - **Recall:** Name the PV phases and the difference between `Retain` and `Delete` without looking.
  - **Log in `notes/mistakes.md`:** Each binding failure and which of class, mode or size caused it.
  - **Next:** Day 3 removes the hand work with a StorageClass.
- **Tutorial (optional):** [Configure a Pod to Use a PersistentVolume for Storage](https://kubernetes.io/docs/tutorials/configuration/configure-persistent-volume-storage/). Go to: Create a PersistentVolume, then Create a PersistentVolumeClaim. Why: the official hand-made PV and PVC walk-through, which checks your own steps against a second set. About 20 min.

### Do
1. Create the backing directory on the host and write `pv.yaml`: a PV `manual-1g` of `1Gi`, `ReadWriteOnce`, `persistentVolumeReclaimPolicy: Retain`, `storageClassName: manual`, `hostPath` `/srv/k8s-pv/manual-1g`:
   ```bash
   sudo mkdir -p /srv/k8s-pv/manual-1g
   kubectl apply -f pv.yaml
   kubectl get pv manual-1g
   ```
2. Write `pvc.yaml`: a claim `data` for `500Mi`, `ReadWriteOnce`, class `manual`. Apply it and see it bind to the larger PV:
   ```bash
   kubectl apply -f pvc.yaml
   kubectl get pv,pvc
   ```
3. Use it from a pod that writes a file, then delete the pod and the claim:
   ```bash
   kubectl run writer --image=busybox:stable $do -- sh -c 'echo kept > /data/proof; sleep 3600' > writer.yaml
   # add the volume (persistentVolumeClaim: claimName: data) and a mount at /data
   kubectl apply -f writer.yaml && sleep 5
   sudo cat /srv/k8s-pv/manual-1g/proof
   kubectl delete pod writer && kubectl delete pvc data
   kubectl get pv manual-1g        # Released, data still on disk
   ```
4. Break it on purpose: re-create the claim. It stays `Pending` even though the PV has the space. Find out why with `kubectl describe pvc data` and `kubectl get pv manual-1g -o jsonpath='{.spec.claimRef}'`.
5. Make the PV available again by removing the stale claim reference, and see the new claim bind to the old data:
   ```bash
   kubectl patch pv manual-1g --type=json -p='[{"op":"remove","path":"/spec/claimRef"}]'
   kubectl get pv,pvc
   ```
6. Ask for something no PV can satisfy (`ReadWriteMany`, or `5Gi`) and read the claim's events. Without a matching StorageClass, nothing will ever provision it.
7. Commit: `git add . && git commit -m "feat: static PV and reclaim policy lab"`.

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
:::

### Check yourself
- A 500Mi claim bound to a 1Gi PV. How much storage does the claim report, and why?
- Why does a `Released` PV not bind to a new claim on its own?
- What happens to the data when a claim bound to a `Delete` PV is removed?

Docs: pv pvpod

## Day 3: StorageClasses and an NFS CSI driver
Goal: Understand dynamic provisioning, then give lab-k3s an NFS-backed StorageClass through a CSI driver.

### Learn (25 min)
- A StorageClass names a provisioner and its parameters. When a claim names the class, the provisioner creates a matching PV automatically. The class marked with the annotation `storageclass.kubernetes.io/is-default-class: "true"` is used by claims that don't name one.
- `volumeBindingMode: Immediate` provisions as soon as the claim exists. `WaitForFirstConsumer` waits until a pod uses the claim, so the volume is created where the pod lands. K3s's `local-path` uses the second, which is why week 1's claim stayed Pending.
- CSI (Container Storage Interface) is how storage drivers plug into Kubernetes. A CSI driver usually has a controller Deployment (create, delete, expand volumes) and a node DaemonSet (mount them on each node). `kubectl get csidrivers` lists what's installed.
- NFS gives you storage that many nodes can mount at once (ReadWriteMany), which you need for shared data and later for KubeVirt live migration.
- **How to learn this:**
  - **Anchor:** A StorageClass makes PVs on demand, and `volumeBindingMode` decides when ([binding mode](https://kubernetes.io/docs/concepts/storage/storage-classes/#volume-binding-mode)).
  - **Break it:** Create a claim on `local-path` and on the NFS class, and compare when each binds. Make your own class the default and then restore it.
  - **Recall:** Write a StorageClass and say what the default-class annotation does.
  - **Log in `notes/mistakes.md`:** Each mount or provisioning error, with the driver pod's log line.
  - **Next:** Day 4 tests what the new storage can and cannot do.

### Do
1. Look at what K3s gives you: `kubectl get storageclass` and `kubectl get sc local-path -o yaml`. Note the provisioner, binding mode and reclaim policy.
2. Set up an NFS export on the Rocky host. `no_root_squash` lets the CSI driver create a folder per volume:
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
3. SELinux: containers writing to NFS mounts need the `virt_use_nfs` boolean on Red Hat family systems. Check it and turn it on:
   ```bash
   getsebool virt_use_nfs
   sudo setsebool -P virt_use_nfs 1
   ```
4. Install the NFS CSI driver with Helm. Check the chart's README for the current version:
   ```bash
   helm repo add csi-driver-nfs https://raw.githubusercontent.com/kubernetes-csi/csi-driver-nfs/master/charts
   helm repo update
   helm search repo csi-driver-nfs --versions | head -3
   helm install csi-driver-nfs csi-driver-nfs/csi-driver-nfs -n kube-system
   kubectl -n kube-system get pods -l app.kubernetes.io/instance=csi-driver-nfs
   kubectl get csidrivers
   ```
5. Write `sc-nfs.yaml`: a StorageClass `nfs-csi` with provisioner `nfs.csi.k8s.io`, parameters `server` (your host IP) and `share: /srv/nfs/k3s`, `reclaimPolicy: Delete`, `volumeBindingMode: Immediate`, `allowVolumeExpansion: true` and mount option `nfsvers=4.1`. Apply it, then claim from it:
   ```bash
   kubectl apply -f sc-nfs.yaml
   kubectl create -f - <<'EOF'
   apiVersion: v1
   kind: PersistentVolumeClaim
   metadata: {name: shared}
   spec:
     accessModes: [ReadWriteMany]
     storageClassName: nfs-csi
     resources: {requests: {storage: 1Gi}}
   EOF
   kubectl get pvc shared && ls /srv/nfs/k3s/
   ```
6. Break it on purpose: create a claim for class `nfs-cs` (a typo). It's Pending forever with no provisioning events. Compare that with a claim that names a real class but asks for an access mode the driver can't do.
7. Commit the StorageClass and claim (no secrets here): `git add . && git commit -m "feat: nfs export and nfs-csi storageclass"`. Also record the export line and SELinux boolean in `infra/host-nfs.md`, because week 11 will need the same setup.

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
:::

### Check yourself
- Why does a `local-path` claim stay Pending until a pod uses it, while an `nfs-csi` claim binds immediately?
- Which part of a CSI driver runs on every node, and why?
- How does a claim with no `storageClassName` pick a class?

Docs: sc dynprov csinfs csi

## Day 4: Access modes and volume expansion
Goal: See ReadWriteOnce and ReadWriteMany behave differently in practice, and grow a volume while it's in use.

### Learn (20 min)
- Access modes describe how a volume may be mounted: `ReadWriteOnce` (RWO) by one node, `ReadOnlyMany` (ROX) read-only by many nodes, `ReadWriteMany` (RWX) read-write by many nodes, and `ReadWriteOncePod` (RWOP) by exactly one pod in the whole cluster. RWO is per node, not per pod, so two pods on the same node can share an RWO volume.
- Which modes you can use depends on the backend. Block-style disks and `local-path` are RWO; NFS can do RWX. RWOP is only for CSI volumes, and the driver must support it.
- To grow a claim, edit `spec.resources.requests.storage` upwards. It only works if the StorageClass has `allowVolumeExpansion: true` and the driver supports it. Claims can't shrink.
- The claim's `status.capacity` shows the size actually provisioned; conditions such as `FileSystemResizePending` show expansion in progress.
- **How to learn this:**
  - **Anchor:** Access mode describes how many nodes or pods may mount a volume; it is limited by the backend ([access modes](https://kubernetes.io/docs/concepts/storage/persistent-volumes/#access-modes)).
  - **Break it:** Mount an RWO volume from two pods on different nodes, then on one node. Try expanding on `local-path` and on NFS, and read each result.
  - **Recall:** Name RWO, ROX, RWX and RWOP and which backend supports each.
  - **Log in `notes/mistakes.md`:** Which expansion attempt failed and the condition on the claim.
  - **Next:** Day 5 gives each replica its own claim.

### Do
1. Run a Deployment `share` with 3 replicas that all mount the `shared` RWX claim and each append their hostname to `/data/who` every 10 seconds. Check that every pod sees every other pod's lines:
   ```bash
   kubectl apply -f share.yaml
   kubectl exec deploy/share -- sort /data/who | uniq -c
   ```
2. Mount a `local-path` RWO claim into a 2-replica Deployment. On a one-node cluster both pods run, because RWO means one node. Write that down: on lab-kubeadm the second pod would be stuck on another node.
3. Try `ReadWriteOncePod` with the `nfs-csi` class and two pods. Record what happens: either the second pod stays Pending with a message about the access mode, or the driver rejects the mode at provisioning time. Both answers teach you something about checking driver support.
4. Expand a volume while it's mounted:
   ```bash
   kubectl patch pvc shared -p '{"spec":{"resources":{"requests":{"storage":"2Gi"}}}}'
   kubectl get pvc shared -w
   kubectl describe pvc shared | sed -n '/Conditions/,/Events/p'
   ```
5. Break it on purpose: try to expand a `local-path` claim. Read the error (the class doesn't allow expansion). Then try to shrink `shared` back to 1Gi and read that error too.
6. Commit: `git add . && git commit -m "feat: access modes and expansion lab"`.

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
:::

### Check yourself
- Can two pods share an RWO volume? Under what condition?
- What three things must be true for `kubectl patch pvc` to grow a volume?
- Which access mode would KubeVirt live migration need, and why?

Docs: pv expand

## Day 5: StatefulSets and per-pod storage
Goal: Run a StatefulSet with a volume per replica and stable names, and know what happens to its claims when you scale or delete it.

### Learn (20 min)
- A StatefulSet gives each replica a stable identity: a fixed name (`db-0`, `db-1`), a stable DNS name through a headless Service (`db-0.db.st.svc.cluster.local`), and its own PVC from `volumeClaimTemplates` (`data-db-0`, `data-db-1`).
- Pods start in order (0, then 1, then 2) and stop in reverse, unless you set `podManagementPolicy: Parallel`. A replacement `db-1` always reattaches to `data-db-1`.
- By default, scaling down or deleting a StatefulSet leaves its PVCs in place, so data isn't lost by accident. `persistentVolumeClaimRetentionPolicy` lets you choose `Delete` for scale-down or deletion.
- StatefulSets fix the identity problem from week 1 day 6, but they don't replicate data. The application (PostgreSQL replication, for example) still has to do that.
- **How to learn this:**
  - **Anchor:** A StatefulSet gives each replica a name, DNS entry and claim of its own ([stable network ID](https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/#stable-network-id), [volume claim templates](https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/#volume-claim-templates)).
  - **Break it:** Delete `db-1` and see it return attached to `data-db-1`. Scale down and check the claims remain.
  - **Recall:** Write a StatefulSet with `volumeClaimTemplates` and its headless Service, and give the DNS name of pod 0.
  - **Log in `notes/mistakes.md`:** Any claim left behind or pod stuck waiting for an earlier one.
  - **Next:** Day 6 times these tasks and rebuilds your week 1 database properly.
- **Tutorial (optional):** [StatefulSet Basics](https://kubernetes.io/docs/tutorials/stateful-application/basic-stateful-set/). Go to: Writing to stable storage. Why: a guided tour of ordered creation, stable names and per-pod storage. About 25 min.

### Do
1. Write `sts.yaml`: a headless Service `db` and a StatefulSet `db` with 3 replicas of `nginx:stable`, each with a `1Gi` `local-path` claim from a `volumeClaimTemplates` entry named `data`, mounted at `/usr/share/nginx/html`. Apply it and watch the ordered start:
   ```bash
   kubectl apply -f sts.yaml
   kubectl get pods -l app=db -w
   kubectl get pvc
   ```
2. Give each pod its own content and reach each one by its stable name:
   ```bash
   for i in 0 1 2; do kubectl exec db-$i -- sh -c "echo db-$i > /usr/share/nginx/html/index.html"; done
   kubectl run t --rm -it --image=busybox:stable --restart=Never -- \
     sh -c 'for i in 0 1 2; do wget -qO- db-$i.db; done'
   ```
3. Delete `db-1` and confirm the replacement has the same name and the same data.
4. Scale to 1 and back to 3. The claims for `db-1` and `db-2` stay while they're scaled away, and the data is still there when they return.
5. Break it on purpose: delete the StatefulSet and its Service, then list the claims. They survive. Re-apply `sts.yaml` and the pods reattach to their old data. Then clean up the claims by hand.
6. Add `persistentVolumeClaimRetentionPolicy: {whenDeleted: Delete, whenScaled: Retain}` and repeat step 5 to see the claims removed with the StatefulSet.
7. Commit: `git add . && git commit -m "feat: statefulset with volumeClaimTemplates"`.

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
- What is the PVC name for replica 2 of StatefulSet `db` with a template called `data`?
- Why doesn't deleting a StatefulSet delete its claims by default?
- Does a StatefulSet replicate data between its pods?

Docs: sts stsbasics

## Day 6 (weekend): Timed storage drills and the week 1 database, done properly
Goal: Do storage tasks against the clock, then move your week 1 database onto a StatefulSet and commit it as an app. Allow about 3 hours.

### Learn (10 min)
- PV, PVC and StorageClass have no `kubectl create` shortcut. In the exam you copy the example from the "Persistent Volumes" page and trim it, so know where on that page each example sits.
- Always verify storage tasks from inside a pod: write a file, delete the pod, and read it back.
- **How to learn this:**
  - **Anchor:** Storage objects have no generators, so speed is knowing which docs example to copy and trim.
  - **Break it:** Do a task, delete the pod and read the file back from a new pod. Make a claim Pending on purpose and fix it from events alone.
  - **Recall:** Write a PV, PVC and pod that mounts it from the docs example in under 6 minutes.
  - **Log in `notes/mistakes.md`:** The slowest lookup in each task and the page that answered it.
  - **Next:** Week 7 mixes every area into timed drills.

### Do
1. Timed drills, docs only, in a fresh namespace each:
   - Create a PV `pv-log` of 2Gi, RWX, `Retain`, hostPath `/srv/k8s-pv/log`, class `manual`, and a claim `pvc-log` of 1Gi that binds to it. (6 min)
   - Mount `pvc-log` at `/var/log/app` in a pod `logger` and prove a file written there reaches the host directory. (4 min)
   - Create a StorageClass `fast-local` using the `rancher.io/local-path` provisioner with `WaitForFirstConsumer` and `Retain`, and make it the default class instead of `local-path`. (6 min)
   - Expand an `nfs-csi` claim from 1Gi to 3Gi and show the new capacity. (3 min)
   - A claim is Pending. Find out why and fix it (set one up yourself first with a mismatched access mode). (5 min)
2. Put your week 1 database into the app structure as a StatefulSet: `apps/db/base` (headless Service, StatefulSet with `volumeClaimTemplates`, password from a Secret named `db-secret` that is not committed) and `apps/db/overlays/lab-k3s`. Apply it with `kubectl apply -k`, create a table, delete the pod, and check the row is still there.
3. Make the default class change from the drill reversible: restore `local-path` as the only default and check with `kubectl get sc`.
4. Write the tasks into `drills/storage/` and the solutions into `drills/solutions/storage/`, add a break/fix scenario for next week (`drills/breakfix/04-released-pv.md`), and fix last week's scenario from memory.
5. Write `notes/week-06.md`, commit, push, open a pull request with what you learned, and merge it:
   ```bash
   cd ~/k8s-lab
   git add . && git commit -m "feat: db as statefulset; drill: storage tasks" && git push -u origin phase-02/week-06-storage
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Stuck? Reference solutions
```yaml fast-local StorageClass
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
# only one default class at a time:
kubectl patch sc local-path -p '{"metadata":{"annotations":{"storageclass.kubernetes.io/is-default-class":"false"}}}'
# K3s re-applies its own local-path manifest when the k3s service restarts, which can
# set the default annotation back; that is fine for a drill.
kubectl patch pvc data -p '{"spec":{"resources":{"requests":{"storage":"3Gi"}}}}'
```
```yaml apps/db/base/statefulset.yaml (excerpt)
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
          envFrom: [{secretRef: {name: db-secret}}]
          env: [{name: PGDATA, value: /var/lib/postgresql/data/pgdata}]
          ports: [{containerPort: 5432, name: pg}]
          volumeMounts: [{name: data, mountPath: /var/lib/postgresql/data}]
  volumeClaimTemplates:
    - metadata: {name: data}
      spec:
        accessModes: [ReadWriteOnce]
        resources: {requests: {storage: 2Gi}}
```
:::

### Check yourself
- Which three storage objects have no `kubectl create` generator?
- Two StorageClasses are marked default. What happens to a claim with no class?
- Why is a StatefulSet a better home for your database than week 1's Deployment, and what risk remains?

Docs: pv sc sts
