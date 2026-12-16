---
week: 11
phase: 3
title: Access control and extension points
short: Access control and extension points
cluster: lab-kubeadm
branch: phase-03/week-11-rbac-extensions
summary: RBAC with Roles, ClusterRoles, bindings and ServiceAccounts. Create a user with a certificate signing request and a kubeconfig. Install a CRD and an operator, and learn where CNI, CSI and CRI plug in.
lede: This week answers two questions: who may do what in the cluster, and how does the cluster grow new abilities. You build users and service accounts with exactly the rights they need, then add a CRD, an operator and an NFS CSI driver to lab-kubeadm.
links: rbac csr crd op
---
RBAC, CRDs and operators, and the CNI, CSI and CRI interfaces all sit in the CKA's cluster architecture domain. The NFS StorageClass you add on day 5 becomes lab-kubeadm's default storage, and it's what live migration uses in week 26.

### Naming used this week
- Namespaces `dev` and `ops`.
- A user `jane` in group `dev`, created from a certificate, with a kubeconfig in `~/kubeconfigs/jane` (outside the repo).
- A ServiceAccount `reporter` in `ops`.

## Day 1: Roles, ClusterRoles and bindings
Goal: Grant exactly the access a task asks for, and prove it with `kubectl auth can-i`.

### Learn (25 min)
- RBAC has four objects. A Role lists allowed verbs on resources in one namespace; a ClusterRole does the same cluster-wide or as a reusable template. A RoleBinding grants a Role or ClusterRole to subjects in one namespace; a ClusterRoleBinding grants a ClusterRole everywhere.
- Rules are allow-only and additive. There's no deny. A subject's rights are the union of everything bound to it.
- Subjects are users, groups and ServiceAccounts. Users and groups aren't API objects: they're whatever names the authenticator reports, such as a certificate's CN and O.
- Verbs map to HTTP: `get`, `list`, `watch`, `create`, `update`, `patch`, `delete`, `deletecollection`. Subresources like `pods/log` and `pods/exec` need their own rules. Resources in API groups need the group, such as `apps` for Deployments.
- `kubectl auth can-i VERB RESOURCE --as=USER` (or `--as=system:serviceaccount:NS:NAME`) checks access without logging in as that user. `--list` shows everything.
- **How to learn this:**
  - **Anchor:** RBAC is a set of additive allow rules joined by bindings: who, what verb, on which resource, in which scope.
  - **Inspect or break:** Write the wrong `apiGroups` on purpose and let `kubectl auth can-i` expose it. Run `--list` for `jane` before and after each binding.
  - **Recall check:** From memory, choose the object for each scope: one namespace, reuse across namespaces, whole cluster, cluster-scoped resource.
  - **Log it:** Log each wrong object choice in `notes/mistakes.md`.
  - **Next:** Day 2 gives `jane` a real certificate, so these rules apply to something that can authenticate.
- **Read more:** [RBAC: Role and ClusterRole](https://kubernetes.io/docs/reference/access-authn-authz/rbac/#role-and-clusterrole); [RBAC: RoleBinding and ClusterRoleBinding](https://kubernetes.io/docs/reference/access-authn-authz/rbac/#rolebinding-and-clusterrolebinding)

### Do
1. Start the branch and create the namespaces:
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-03/week-11-rbac-extensions
   mkdir -p phase-03-cluster-admin/week-11 && cd $_
   kubectl config use-context lab-kubeadm
   kubectl create ns dev; kubectl create ns ops
   ```
2. Create a Role that can read pods and their logs and manage Deployments in `dev`, then bind it to user `jane`:
   ```bash
   kubectl -n dev create role developer \
     --verb=get,list,watch --resource=pods,pods/log \
     $do > role-developer.yaml
   vim role-developer.yaml     # add a second rule: apps/deployments with get,list,watch,create,update,patch,delete
   kubectl apply -f role-developer.yaml
   kubectl -n dev create rolebinding jane-developer --role=developer --user=jane $do > rb-jane.yaml
   kubectl apply -f rb-jane.yaml
   ```
3. Prove it from the outside:
   ```bash
   kubectl auth can-i list pods -n dev --as=jane
   kubectl auth can-i get pods/log -n dev --as=jane
   kubectl auth can-i create deployments.apps -n dev --as=jane
   kubectl auth can-i delete pods -n dev --as=jane          # no
   kubectl auth can-i list pods -n ops --as=jane            # no
   kubectl auth can-i --list -n dev --as=jane
   ```
4. Reuse a ClusterRole in one namespace: bind the built-in `view` ClusterRole to group `dev` in namespace `ops` with a RoleBinding, and check `kubectl auth can-i list pods -n ops --as=anyone --as-group=dev`.
5. Write a ClusterRole `node-reader` (get, list, watch on `nodes`) and bind it cluster-wide to `jane` with a ClusterRoleBinding. Nodes are cluster-scoped, so a RoleBinding can't grant them.
6. Break it on purpose: write the Deployment rule with `apiGroups: [""]` instead of `["apps"]`. `can-i create deployments.apps` says no. Fix it.
7. Commit the RBAC manifests: `git add . && git commit -m "feat: roles, clusterroles and bindings for jane"`.

:::details Stuck? Reference solution (write yours first)
```yaml role-developer.yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: developer
  namespace: dev
rules:
  - apiGroups: [""]
    resources: ["pods", "pods/log"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["apps"]
    resources: ["deployments"]
    verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
```
```yaml node-reader.yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: node-reader
rules:
  - apiGroups: [""]
    resources: ["nodes"]
    verbs: ["get", "list", "watch"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: jane-node-reader
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: node-reader
subjects:
  - kind: User
    name: jane
    apiGroup: rbac.authorization.k8s.io
```
:::

### Check yourself
- Can a RoleBinding reference a ClusterRole? What scope does the result have?
- Why does reading logs need a separate `pods/log` rule?
- How do you grant access to nodes, and why not with a Role?

Docs: rbac a4-authz

## Day 2: A real user with a certificate and a kubeconfig
Goal: Create user `jane` from a certificate signed by the cluster CA, give her a working kubeconfig, and see RBAC apply to her for real.

### Learn (20 min)
- With client certificate authentication, the certificate's Common Name (CN) is the username and each Organisation (O) is a group. Anyone holding a certificate signed by the cluster CA is authenticated.
- The CertificateSigningRequest API lets you get a certificate signed without touching the CA key: submit a CSR with signer `kubernetes.io/kube-apiserver-client`, approve it, and read the signed certificate from its status.
- Certificates can't be revoked in Kubernetes. To remove a certificate user's access, remove their RBAC bindings, and keep `expirationSeconds` short.
- A kubeconfig has three lists (clusters, users, contexts) and a current context. `kubectl config set-cluster`, `set-credentials` and `set-context` build one from parts.
- **How to learn this:**
  - **Anchor:** Kubernetes has no user objects. A signed certificate's CN and O are the username and groups.
  - **Inspect or break:** Issue a second certificate with no `O=dev` and compare what each can do. Decode both with `openssl x509`.
  - **Recall check:** Without notes, write the CSR fields that matter: `signerName`, `usages`, `expirationSeconds` and `request`.
  - **Log it:** Log any approval or kubeconfig mistake in `notes/mistakes.md`.
  - **Next:** Day 3 gives a workload an identity instead of a person.
- **Read more:** [Certificate signing requests: signers](https://kubernetes.io/docs/reference/access-authn-authz/certificate-signing-requests/#signers); [Authenticating: X.509 client certificates](https://kubernetes.io/docs/reference/access-authn-authz/authentication/#x509-client-certificates)
- **Tutorial (optional):** [Issue a Certificate for a Kubernetes API Client Using a CertificateSigningRequest](https://kubernetes.io/docs/tasks/tls/certificate-issue-client-csr/). Go to: Create private key, then Configure the certificate into kubeconfig. Why: the official end-to-end user certificate flow, to compare with the one in the day's lab. About 20 min.

### Do
1. Create a key and CSR for `jane` in group `dev`, outside the repo:
   ```bash
   mkdir -p ~/kubeconfigs && cd ~/kubeconfigs
   openssl genrsa -out jane.key 2048
   openssl req -new -key jane.key -subj "/CN=jane/O=dev" -out jane.csr
   ```
2. Submit and approve it through the API, with a 30-day lifetime:
   ```bash
   cat <<EOF | kubectl apply -f -
   apiVersion: certificates.k8s.io/v1
   kind: CertificateSigningRequest
   metadata:
     name: jane
   spec:
     request: $(base64 -w0 jane.csr)
     signerName: kubernetes.io/kube-apiserver-client
     expirationSeconds: 2592000
     usages: ["client auth"]
   EOF
   kubectl get csr jane
   kubectl certificate approve jane
   kubectl get csr jane -o jsonpath='{.status.certificate}' | base64 -d > jane.crt
   openssl x509 -in jane.crt -noout -subject -enddate
   ```
3. Build a standalone kubeconfig for her:
   ```bash
   kubectl config view --raw -o jsonpath='{.clusters[?(@.name=="kubernetes")].cluster.certificate-authority-data}' | base64 -d > ca.crt
   export KUBECONFIG=~/kubeconfigs/jane
   kubectl config set-cluster lab-kubeadm --server=https://cp.lab:6443 --certificate-authority=ca.crt --embed-certs
   kubectl config set-credentials jane --client-certificate=jane.crt --client-key=jane.key --embed-certs
   kubectl config set-context jane@lab-kubeadm --cluster=lab-kubeadm --user=jane --namespace=dev
   kubectl config use-context jane@lab-kubeadm
   unset KUBECONFIG
   ```
4. Use it and watch RBAC answer:
   ```bash
   kubectl --kubeconfig ~/kubeconfigs/jane get pods
   kubectl --kubeconfig ~/kubeconfigs/jane create deploy app --image=nginx:stable
   kubectl --kubeconfig ~/kubeconfigs/jane get pods -n ops     # allowed through group dev from day 1
   kubectl --kubeconfig ~/kubeconfigs/jane delete pod --all    # forbidden
   kubectl --kubeconfig ~/kubeconfigs/jane auth whoami
   ```
5. Break it on purpose: make a second CSR with `/CN=jane` but no `O=dev`, approve it, and use it. The group-based access from day 1 disappears while the user-based access stays. That's the CN and O mapping in action.
6. Confirm `~/kubeconfigs` is outside the repo and that `.gitignore` would catch it anyway, then commit only the CSR manifest template (with the request field emptied) to `phase-03-cluster-admin/week-11/csr-template.yaml`: `git add . && git commit -m "feat: csr user template"`.

:::details Stuck? Reference for the user without a group
```bash
openssl genrsa -out jane2.key 2048
openssl req -new -key jane2.key -subj "/CN=jane" -out jane2.csr
# submit as CSR jane2 (same YAML, new name and request), then
kubectl certificate approve jane2
kubectl get csr jane2 -o jsonpath='{.status.certificate}' | base64 -d > jane2.crt
# build ~/kubeconfigs/jane2 exactly as for jane, then compare
kubectl --kubeconfig ~/kubeconfigs/jane2 get pods -n dev    # allowed: bound to the user jane
kubectl --kubeconfig ~/kubeconfigs/jane2 get pods -n ops    # Forbidden: that came from group dev
```
:::

### Check yourself
- Where do the username and groups come from in a client certificate?
- How do you take access away from a certificate user before the certificate expires?
- Which signer name issues client certificates for the API server?

Docs: csr authn kubeconfig

## Day 3: ServiceAccounts
Goal: Give a pod its own identity with only the API rights it needs, and call the API from inside it.

### Learn (20 min)
- A ServiceAccount is the identity of a process in a pod. Every namespace has a `default` one, which has no RBAC rights beyond discovery. Its username is `system:serviceaccount:NAMESPACE:NAME`.
- Pods get a short-lived, automatically rotated token mounted at `/var/run/secrets/kubernetes.io/serviceaccount/`, along with the CA certificate and namespace. These are projected tokens bound to the pod; they're no longer long-lived Secrets.
- `kubectl create token SA` issues a token on demand, for testing or for tools outside the cluster.
- `automountServiceAccountToken: false` on the ServiceAccount or the pod stops the token being mounted, which is right for any workload that never talks to the API.
- **How to learn this:**
  - **Anchor:** A ServiceAccount is a pod's identity. Its token is projected, short-lived and tied to the pod.
  - **Inspect or break:** Call the API from inside the pod with its token, read the 403 body, then decode the token's claims. Break the name with a typo and find where the error appears.
  - **Recall check:** State the full username of a ServiceAccount, and what the `default` one may do.
  - **Log it:** Log which place showed you the typo error first in `notes/mistakes.md`.
  - **Next:** Day 4 adds new resource types for these identities to use.
- **Read more:** [Service accounts](https://kubernetes.io/docs/concepts/security/service-accounts/); [Configure service accounts for pods](https://kubernetes.io/docs/tasks/configure-pod-container/configure-service-account/)
- **Tutorial (optional):** [Configure Service Accounts for Pods](https://kubernetes.io/docs/tasks/configure-pod-container/configure-service-account/). Go to: Manually create an API token for a ServiceAccount. Why: worked examples of token creation and opting out of automounting. About 15 min.

### Do
1. Create the ServiceAccount and a Role that can only list pods and ConfigMaps in `ops`:
   ```bash
   kubectl -n ops create sa reporter
   kubectl -n ops create role reporter --verb=get,list --resource=pods,configmaps
   kubectl -n ops create rolebinding reporter --role=reporter --serviceaccount=ops:reporter
   kubectl auth can-i list pods -n ops --as=system:serviceaccount:ops:reporter
   ```
2. Run a pod as `reporter` and call the API with the mounted token:
   ```bash
   kubectl -n ops run reporter --image=curlimages/curl:latest --overrides='{"spec":{"serviceAccountName":"reporter"}}' -- sleep 3600
   kubectl -n ops exec reporter -- sh -c '
     D=/var/run/secrets/kubernetes.io/serviceaccount
     curl -s --cacert $D/ca.crt -H "Authorization: Bearer $(cat $D/token)" \
       https://kubernetes.default.svc/api/v1/namespaces/ops/pods | grep "\"name\"" | head -5'
   ```
3. Try something it isn't allowed to do from the same pod (list Secrets) and read the 403 body: it names the user and the missing verb.
4. Decode the token's claims to see what it's bound to:
   ```bash
   kubectl -n ops exec reporter -- cat /var/run/secrets/kubernetes.io/serviceaccount/token | cut -d. -f2 | base64 -d 2>/dev/null; echo
   kubectl -n ops create token reporter --duration=10m | cut -d. -f2 | base64 -d 2>/dev/null; echo
   ```
   Look for the pod name, the expiry and the audience.
5. Write `no-token.yaml`: a Deployment in `ops` that sets `automountServiceAccountToken: false` and check the token directory isn't there.
6. Break it on purpose: create a pod with `serviceAccountName: reportr` (a typo). Find the error: it's on the ReplicaSet or in the pod events, depending on how you created it. Note the exact message.
7. Commit: `git add . && git commit -m "feat: serviceaccount with least privilege"`.

:::details Stuck? Reference for no token and the typo
```yaml no-token.yaml
apiVersion: apps/v1
kind: Deployment
metadata: {name: no-token, namespace: ops}
spec:
  replicas: 1
  selector: {matchLabels: {app: no-token}}
  template:
    metadata: {labels: {app: no-token}}
    spec:
      automountServiceAccountToken: false
      containers:
        - {name: c, image: busybox:stable, command: [sleep, "3600"]}
```
```bash
kubectl -n ops exec deploy/no-token -- ls /var/run/secrets/kubernetes.io/    # no such directory
kubectl -n ops get events --sort-by=.lastTimestamp | tail -3                 # serviceaccount "reportr" not found
kubectl -n ops get rs -o wide                                                # for a Deployment, the error is on the ReplicaSet
```
:::

### Check yourself
- What's the full username of ServiceAccount `reporter` in namespace `ops`?
- What can the `default` ServiceAccount do out of the box?
- Why are mounted tokens safer now than the old token Secrets?

Docs: sa satask

## Day 4: CRDs and an operator
Goal: Extend the API with your own resource type, then install an operator that does real work with its own custom resources.

### Learn (25 min)
- A CustomResourceDefinition (CRD) adds a new resource type to the API: its group, names, scope and an OpenAPI schema for validation. Once it exists, `kubectl get`, `explain`, RBAC and watch all work for it like a built-in type.
- A CRD on its own only stores data. An operator is a controller (usually a Deployment) that watches those custom resources and acts on them: creates objects, calls external systems, and reports status back.
- cert-manager is a good first operator: you declare an `Issuer` and a `Certificate`, and it creates and renews a TLS Secret for you.
- The CKA expects you to install operators and CRDs and work with their resources, not to write controllers.
- **How to learn this:**
  - **Anchor:** A CRD is a new table in the API. An operator is the controller that makes rows in that table do something.
  - **Inspect or break:** Scale cert-manager to zero, delete the Secret, and see nothing recreate it. Submit `retain: 99` and read the schema error.
  - **Recall check:** From memory, say what a CRD gives you without a controller, and what an operator adds.
  - **Log it:** Log each schema or Helm mistake in `notes/mistakes.md`.
  - **Next:** Day 5 looks at the other extension points: runtime, network and storage.
- **Read more:** [Custom resources](https://kubernetes.io/docs/concepts/extend-kubernetes/api-extension/custom-resources/); [Operator pattern](https://kubernetes.io/docs/concepts/extend-kubernetes/operator/)
- **Tutorial (optional):** [Extend the Kubernetes API with CustomResourceDefinitions](https://kubernetes.io/docs/tasks/extend-kubernetes/custom-resources/custom-resource-definitions/). Go to: Create a CustomResourceDefinition, then Create custom objects. Why: a minimal CRD example, which is a small base to read before the operator. About 15 min.

### Do
1. Write `crd-backup.yaml`, a CRD for a namespaced resource `Backup` (`backups.lab.example.com`, short name `bk`) with `spec.schedule` (string, required) and `spec.retain` (integer, 1 to 30). Apply it and explore:
   ```bash
   kubectl apply -f crd-backup.yaml
   kubectl api-resources | grep lab.example.com
   kubectl explain backup.spec
   ```
2. Create a valid `Backup` and an invalid one (`retain: 99`), and read the validation error:
   ```bash
   kubectl -n ops apply -f - <<'EOF'
   apiVersion: lab.example.com/v1
   kind: Backup
   metadata:
     name: nightly
   spec:
     schedule: "0 2 * * *"
     retain: 7
   EOF
   kubectl -n ops get bk
   ```
   Note that nothing happens: there's no controller.
3. Install cert-manager with Helm, including its CRDs. Check its docs for the current version:
   ```bash
   helm repo add jetstack https://charts.jetstack.io && helm repo update
   helm install cert-manager jetstack/cert-manager -n cert-manager --create-namespace --set crds.enabled=true
   kubectl -n cert-manager get pods
   kubectl get crd | grep cert-manager.io
   ```
4. Ask the operator for a certificate and watch it do the work:
   ```bash
   kubectl apply -f - <<'EOF'
   apiVersion: cert-manager.io/v1
   kind: ClusterIssuer
   metadata:
     name: selfsigned
   spec:
     selfSigned: {}
   ---
   apiVersion: cert-manager.io/v1
   kind: Certificate
   metadata:
     name: demo
     namespace: dev
   spec:
     secretName: demo-tls
     dnsNames: ["demo.lab.test"]
     issuerRef:
       name: selfsigned
       kind: ClusterIssuer
   EOF
   kubectl -n dev get certificate,secret demo-tls
   kubectl -n dev describe certificate demo | sed -n '/Events/,$p'
   ```
5. Break it on purpose: delete the `demo-tls` Secret and watch the operator recreate it. Then scale the cert-manager Deployment to 0, delete the Secret again, and see that nothing brings it back until you scale it up.
6. Commit the CRD, the Backup and the cert-manager manifests (Helm values, Issuer, Certificate): `git add . && git commit -m "feat: custom backup CRD and cert-manager operator"`.

:::details Stuck? Reference solution (write yours first)
```yaml crd-backup.yaml
apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: backups.lab.example.com
spec:
  group: lab.example.com
  scope: Namespaced
  names:
    plural: backups
    singular: backup
    kind: Backup
    shortNames: [bk]
  versions:
    - name: v1
      served: true
      storage: true
      schema:
        openAPIV3Schema:
          type: object
          properties:
            spec:
              type: object
              required: [schedule]
              properties:
                schedule:
                  type: string
                retain:
                  type: integer
                  minimum: 1
                  maximum: 30
      additionalPrinterColumns:
        - name: Schedule
          type: string
          jsonPath: .spec.schedule
```
:::

### Check yourself
- What does a CRD give you without a controller, and what doesn't it?
- How does cert-manager know you want a certificate?
- Which command lists every resource type the cluster serves, including custom ones?

Docs: crd crdtask op certmgr

## Day 5: CNI, CSI and CRI, and NFS storage for lab-kubeadm
Goal: Find where each plug-in interface lives on a node, and add the NFS CSI driver as lab-kubeadm's default storage.

### Learn (20 min)
- CRI: the kubelet talks gRPC to the runtime's socket, set by `containerRuntimeEndpoint` in the kubelet configuration file or by the `--container-runtime-endpoint` flag (`unix:///run/containerd/containerd.sock`). `crictl` speaks the same protocol, which is why it works when the API server doesn't.
- CNI: when a pod sandbox starts, the runtime runs the plug-in binaries in `/opt/cni/bin` according to the config in `/etc/cni/net.d/` (the first file alphabetically wins). Calico's agent then programs routes and policy on the node.
- CSI: a storage driver registers a `CSIDriver` object, runs a controller (provision, attach, expand) and a node plug-in DaemonSet (mount). `kubectl get csidrivers,csinodes` shows what's installed and on which nodes.
- lab-kubeadm has no StorageClass yet. The NFS export you made for K3s in week 6 can serve the VMs too, over the libvirt network.
- **How to learn this:**
  - **Anchor:** CRI, CNI and CSI are three sockets or folders on the node. The kubelet and runtime call out to plug-ins there.
  - **Inspect or break:** Move the CNI config out on `worker2`, create a pod pinned to it and read the `ContainerCreating` event. Find the CRI socket on a worker.
  - **Recall check:** Name the path for each: CRI socket, CNI config, CNI binaries. Say which CSI parts run where.
  - **Log it:** Log which path you looked in first and was wrong, in `notes/mistakes.md`.
  - **Next:** Day 6 times the RBAC and extension tasks together.
- **Read more:** [Container runtimes](https://kubernetes.io/docs/setup/production-environment/container-runtimes/); [CSI volumes](https://kubernetes.io/docs/concepts/storage/volumes/#csi)

### Do
1. Inspect CRI on a worker:
   ```bash
   ssh lab@worker1
   sudo grep -i containerRuntimeEndpoint /var/lib/kubelet/config.yaml /var/lib/kubelet/kubeadm-flags.env
   sudo crictl version; sudo crictl info | jq -r '.config.cni.confDir, .config.cni.binDir' 2>/dev/null
   ls /run/containerd/
   ```
2. Inspect CNI on the same node:
   ```bash
   ls /etc/cni/net.d/ /opt/cni/bin/
   sudo cat /etc/cni/net.d/10-calico.conflist | jq '.plugins[].type'
   ip route | grep -E 'cali|vxlan' | head
   exit
   ```
3. Break it on purpose: on `worker2`, move `/etc/cni/net.d/10-calico.conflist` to `/root/` and create a pod pinned to `worker2` with `nodeName`. It stays in `ContainerCreating`; read the event. Put the file back. (Calico's install container may recreate it on its own: if so, note how quickly.)
4. Export NFS to the libvirt network from the Rocky host (the `libvirt` firewalld zone covers `virbr0`):
   ```bash
   sudo mkdir -p /srv/nfs/kubeadm
   echo "/srv/nfs/kubeadm 192.168.122.0/24(rw,sync,no_subtree_check,no_root_squash)" | sudo tee /etc/exports.d/kubeadm.exports
   sudo exportfs -rav
   sudo firewall-cmd --permanent --zone=libvirt --add-service=nfs && sudo firewall-cmd --reload
   ssh lab@worker1 'sudo mount -t nfs4 192.168.122.1:/srv/nfs/kubeadm /mnt && ls -ld /mnt && sudo umount /mnt'
   for h in worker1 worker2; do ssh lab@$h 'sudo setsebool -P virt_use_nfs 1'; done
   ```
5. Install the NFS CSI driver and a default StorageClass on lab-kubeadm:
   ```bash
   helm repo add csi-driver-nfs https://raw.githubusercontent.com/kubernetes-csi/csi-driver-nfs/master/charts && helm repo update
   helm --kube-context lab-kubeadm install csi-driver-nfs csi-driver-nfs/csi-driver-nfs -n kube-system
   kubectl apply -f - <<'EOF'
   apiVersion: storage.k8s.io/v1
   kind: StorageClass
   metadata:
     name: nfs-csi
     annotations:
       storageclass.kubernetes.io/is-default-class: "true"
   provisioner: nfs.csi.k8s.io
   parameters:
     server: 192.168.122.1
     share: /srv/nfs/kubeadm
   reclaimPolicy: Delete
   volumeBindingMode: Immediate
   allowVolumeExpansion: true
   mountOptions: [nfsvers=4.1]
   EOF
   kubectl get csidrivers,csinodes,sc
   ```
6. Test it with a ReadWriteMany claim used by pods on both workers, and confirm a file written on one is read on the other.
7. Commit the StorageClass to `clusters/lab-kubeadm/storageclass-nfs.yaml`, add the export to `infra/host-nfs.md`, and commit: `git add . && git commit -m "feat: nfs-csi default storage for lab-kubeadm"`.

:::details Stuck? Reference ReadWriteMany test
```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: shared-test}
spec:
  accessModes: [ReadWriteMany]
  resources: {requests: {storage: 1Gi}}
```
```bash
kubectl get pvc shared-test              # Bound, class nfs-csi (the default)
kubectl run w1 --image=busybox:stable --overrides='{"spec":{"nodeName":"worker1","containers":[{"name":"w1","image":"busybox:stable","command":["sh","-c","echo hi > /d/f; sleep 3600"],"volumeMounts":[{"name":"v","mountPath":"/d"}]}],"volumes":[{"name":"v","persistentVolumeClaim":{"claimName":"shared-test"}}]}}'
# a second pod on worker2 with the same claim; kubectl exec it and cat /d/f
```
If the pod stays in `ContainerCreating`, read its event: the usual causes are the NFS export, the firewalld `libvirt` zone or the SELinux `virt_use_nfs` boolean.
:::

### Check yourself
- The API server is down. Which tool still lists containers on a node, and through which interface?
- Where does a node find its CNI configuration, and which file wins if there are two?
- Which two components does a typical CSI driver run, and what does each do?

Docs: cni cri csi csinfs

## Day 6 (weekend): Timed access and extension drills
Goal: Do RBAC, ServiceAccount and CRD tasks against the clock, then merge the week. Allow about 2.5 hours.

### Learn (10 min)
- RBAC tasks are fast with generators: `kubectl create role`, `clusterrole`, `rolebinding`, `clusterrolebinding`, `serviceaccount` and `token` all exist. Always finish with `kubectl auth can-i ... --as`.
- Read the task for scope words: "in namespace X" means Role plus RoleBinding; "across the cluster" or a cluster-scoped resource means ClusterRole plus ClusterRoleBinding.
- **How to learn this:**
  - **Anchor:** Fast RBAC means picking the right scope, generating with `kubectl create`, and always proving it with `can-i`.
  - **Inspect or break:** Break each grant on purpose: wrong namespace, wrong group, wrong resource. Make `can-i` fail before you fix it.
  - **Recall check:** Do task 1 with no docs and no notes, and say its scope choice out loud.
  - **Log it:** Log your slowest task and why in `notes/mistakes.md`.
  - **Next:** Week 12 uses all of this to find faults you didn't make.
- **Read more:** [RBAC: command-line utilities](https://kubernetes.io/docs/reference/access-authn-authz/rbac/#command-line-utilities); [Certificate signing requests: approval and rejection with kubectl](https://kubernetes.io/docs/reference/access-authn-authz/certificate-signing-requests/#approval-rejection-kubectl)

### Do
1. Timed tasks, docs only. Reset with a fresh namespace each time.
   - Task 1 (4 min): Create ServiceAccount `deployer` in `ci`. It may create, update and delete Deployments in `ci` only. Prove it can create one and can't delete pods.
   - Task 2 (4 min): Group `auditors` must be able to read (get, list, watch) every Secret in the cluster. Prove it with `--as-group`.
   - Task 3 (8 min): Create user `bob` with a certificate (CN `bob`), approve it through the CSR API, build a kubeconfig at `/tmp/bob.kubeconfig`, and give him `view` in namespace `ci`.
   - Task 4 (5 min): A pod in `ci` gets 403 when listing ConfigMaps. Find which ServiceAccount it uses and fix its access without changing the pod. (Set it up yourself first.)
   - Task 5 (5 min): List every CRD installed by cert-manager, and print the `spec.secretName` of every Certificate in the cluster.
   - Task 6 (3 min): Which CNI plug-in configuration is the kubelet's runtime using on `worker1`? Give the file name.
2. Write the tasks into `drills/rbac/` and the solutions into `drills/solutions/rbac/`, and add a break/fix scenario for week 12: a Deployment whose pods can't start because its ServiceAccount doesn't exist.
3. Write `notes/week-11.md`, commit, push, open a pull request with what you learned, and merge it:
   ```bash
   git add . && git commit -m "drill: rbac and extension tasks" && git push -u origin phase-03/week-11-rbac-extensions
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Reference solutions
```bash
# 1
k create ns ci; k -n ci create sa deployer
k -n ci create role deployer --verb=create,update,delete,get,list --resource=deployments.apps
k -n ci create rolebinding deployer --role=deployer --serviceaccount=ci:deployer
k auth can-i create deployments -n ci --as=system:serviceaccount:ci:deployer
k auth can-i delete pods -n ci --as=system:serviceaccount:ci:deployer      # no
# 2
k create clusterrole secret-reader --verb=get,list,watch --resource=secrets
k create clusterrolebinding auditors --clusterrole=secret-reader --group=auditors
k auth can-i list secrets -A --as=someone --as-group=auditors
# 3: as day 2 with bob, then
k -n ci create rolebinding bob-view --clusterrole=view --user=bob
# 4
k -n ci get pod <pod> -o jsonpath='{.spec.serviceAccountName}'
k -n ci create role cm-read --verb=get,list --resource=configmaps
k -n ci create rolebinding cm-read --role=cm-read --serviceaccount=ci:<that-sa>
# 5
k get crd -o name | grep cert-manager.io
k get certificates -A -o jsonpath='{range .items[*]}{.metadata.namespace}/{.metadata.name}: {.spec.secretName}{"\n"}{end}'
# 6
ssh lab@worker1 'ls /etc/cni/net.d/'     # the first file in sort order
```
:::

### Check yourself
- Which task needed a ClusterRole, and why?
- How did you prove each grant worked?
- What would you check first if a user's kubeconfig gets "Unauthorized" rather than "Forbidden"?

Docs: rbac csr sa crd
