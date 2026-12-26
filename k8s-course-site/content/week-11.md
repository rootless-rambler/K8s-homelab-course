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
Six sessions, Days 1 to 6. Until now you have used the cluster as `kubernetes-admin`, who may do anything. This week answers two new questions. **Who may do what?** (RBAC, users with certificates, ServiceAccounts for pods.) **How does the cluster learn new tricks?** (CRDs and operators, plus the three plug-in sockets for containers, networking and storage.) RBAC, CRDs, operators and CNI, CSI and CRI all sit in the CKA's cluster architecture domain. The NFS StorageClass you add on Day 5 becomes lab-kubeadm's default storage, and live migration uses it in week 26.

Each day has the usual shape: **Learn** (read it first), **Do** (steps, each with what you should see), **Check yourself**. Expected output was written from how the tools behave rather than captured from a real run, so small differences are normal.

### Naming used this week
- Namespaces `dev` and `ops`.
- A user `jane` in group `dev`, created from a certificate, with a kubeconfig in `~/kubeconfigs/jane` (outside the repo).
- A ServiceAccount `reporter` in `ops`.

### This week's git habit
- Work on the branch `phase-03/week-11-rbac-extensions`; manifests go in `phase-03-cluster-admin/week-11/`.
- Every day ends with a commit. Day 6 pushes, opens a pull request and merges.
- Private keys, certificates and kubeconfigs for `jane` live in `~/kubeconfigs/`, never in the repo.

## Day 1: Roles, ClusterRoles and bindings
Goal: Grant exactly the access a task asks for, and prove it with `kubectl auth can-i`.

:::note
**Outside reading needed today: none.**
:::

### Learn (25 min)

#### The problem: one key opens every door
Your `kubernetes-admin` kubeconfig can delete every namespace in the cluster. That's fine for you, but you wouldn't give it to a developer who only needs to see their own app's logs, or to a monitoring pod that only reads pod lists. Kubernetes needs a way to say "this person may do these things, here, and nothing else". That way is **RBAC**: role-based access control.

#### How the API server decides, in three steps
Every request to the API server passes through three gates, in order:
1. **Authentication**: *who are you?* The API server checks your credential (a client certificate, a token) and gets a username and a list of groups. If it can't, the answer is `401 Unauthorized`.
2. **Authorisation**: *are you allowed to do this?* RBAC looks for a rule that allows this user (or one of their groups) this verb on this resource in this namespace. If none, the answer is `403 Forbidden`.
3. **Admission**: *is the request itself acceptable?* Checks such as quotas and policies (you'll meet these later).

Today is all about step 2. Tomorrow and Day 3 are about step 1.

#### The four objects: job descriptions and contracts
Picture an office building.
- A **Role** is a job description: "may read pods and read their logs". It lists permissions, but names nobody. A Role belongs to one namespace, like a job description for one department.
- A **ClusterRole** is the same, but not tied to a namespace. Use it for cluster-wide things (nodes, namespaces themselves), or as a reusable template that many departments can hand out.
- A **RoleBinding** is an employment contract: "jane gets the job description `developer`, in department `dev`". It connects a Role (or a ClusterRole) to people, and only grants it *inside its own namespace*.
- A **ClusterRoleBinding** is a company-wide contract: "jane gets ClusterRole `node-reader`, everywhere".

```text Which objects to use
"in namespace X"                        → Role         + RoleBinding in X
"the same rights in several namespaces"  → ClusterRole  + one RoleBinding per namespace
"across the whole cluster"              → ClusterRole  + ClusterRoleBinding
cluster-scoped resource (nodes, PVs)    → ClusterRole  + ClusterRoleBinding (a RoleBinding can't grant it)
```

Where the analogy breaks down: in a real office, a manager can say "you may NOT enter the server room". RBAC has **no deny rules**. Everything is forbidden until something allows it, and a person's rights are the *sum* of every binding that mentions them or their groups. To take a right away, you remove the binding that gives it.

#### Who can be a subject
The "people" in a binding are called **subjects**, of three kinds:
- **User**: a name such as `jane`. Kubernetes has no user objects! A user is just whatever name the authenticator reports. With certificates, that is the certificate's Common Name (Day 2).
- **Group**: a name such as `dev`, also just reported by the authenticator.
- **ServiceAccount**: an identity for pods, which *is* a real object in a namespace (Day 3).

#### Reading a rule
A rule has three lists: **apiGroups**, **resources** and **verbs**. The API group is the part before the `/` in a manifest's `apiVersion`: a Deployment is `apps/v1`, so its group is `apps`. Pods, Services, ConfigMaps and Secrets are `v1`, which is the **core group**, written as the empty string `""`. Getting the group wrong is the most common RBAC mistake, and RBAC won't warn you: it just never matches.

```yaml role-developer.yaml, annotated
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: developer
  namespace: dev                  # a Role always lives in one namespace
rules:
  - apiGroups: [""]               # "" = the core group: pods, services, configmaps, secrets...
    resources: ["pods", "pods/log"]   # pods/log is a SUBRESOURCE: reading logs needs its own entry
    verbs: ["get", "list", "watch"]
  - apiGroups: ["apps"]           # Deployments are apps/v1, so group "apps"
    resources: ["deployments"]    # always the plural, lower-case name
    verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
```

The **verbs** match what a client does: `get` (one object), `list` (all of them), `watch` (stream changes), `create`, `update` (replace), `patch` (change part), `delete`, `deletecollection`. **Subresources** like `pods/log` (read logs) and `pods/exec` (exec into a pod) need their own entries, which is how you can let someone read logs without letting them run commands inside containers.

And the binding that hands it out:

```yaml rb-jane.yaml, annotated
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: jane-developer
  namespace: dev                  # the grant only applies in this namespace
roleRef:                          # WHICH job description (can't be changed later; delete and recreate)
  apiGroup: rbac.authorization.k8s.io
  kind: Role                      # or ClusterRole
  name: developer
subjects:                         # WHO gets it
  - kind: User
    name: jane
    apiGroup: rbac.authorization.k8s.io
```

#### Checking without logging in
`kubectl auth can-i VERB RESOURCE -n NS --as=USER` asks the API server "would this be allowed for jane?" and prints `yes` or `no`. It works because your admin identity is allowed to *impersonate* others. Add `--as-group=GROUP` to test a group, use `--as=system:serviceaccount:NS:NAME` for a ServiceAccount, and use `--list` to see everything a subject may do in a namespace. Always finish an RBAC task by proving it with `can-i`.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Authentication | Proving who you are (fails with 401) |
| Authorisation | Deciding what you may do (fails with 403) |
| Role / ClusterRole | A list of allowed verbs on resources, in a namespace / not tied to one |
| RoleBinding / ClusterRoleBinding | Grants a role to subjects, in one namespace / everywhere |
| Subject | Who a binding grants to: User, Group or ServiceAccount |
| API group | The part of `apiVersion` before the `/`; `""` for core resources |
| Subresource | A part of a resource with its own permission, such as `pods/log` |
| Impersonation | Acting as another user for one command (`--as`) |

### Do

1. **Start the branch and create the namespaces.** `$do` is the shortcut from week 2; set it again in case this is a new shell:
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-03/week-11-rbac-extensions
   mkdir -p phase-03-cluster-admin/week-11 && cd phase-03-cluster-admin/week-11
   kubectl config use-context lab-kubeadm
   export do="--dry-run=client -o yaml"
   kubectl create ns dev; kubectl create ns ops
   ```
   You should see `namespace/dev created` and `namespace/ops created`.

2. **Generate the Role and binding, then finish them by hand.** `kubectl create role` can only write one rule, so generate a starting file and add the second rule yourself:
   ```bash
   kubectl -n dev create role developer --verb=get,list,watch --resource=pods,pods/log $do > role-developer.yaml
   vim role-developer.yaml
   ```
   Add the `apps`/`deployments` rule from the annotated example under `rules:` (you can delete the `creationTimestamp: null` line). Save and quit vim with `Esc`, then `:wq`. Then:
   ```bash
   kubectl apply -f role-developer.yaml
   kubectl -n dev create rolebinding jane-developer --role=developer --user=jane $do > rb-jane.yaml
   kubectl apply -f rb-jane.yaml
   ```
   You should see `role.rbac.authorization.k8s.io/developer created` and `rolebinding.rbac.authorization.k8s.io/jane-developer created`. Notice that you just granted rights to a user who doesn't exist yet. That's legal: a binding just holds a name.

3. **Prove it from the outside.**
   ```bash
   kubectl auth can-i list pods -n dev --as=jane
   kubectl auth can-i get pods/log -n dev --as=jane
   kubectl auth can-i create deployments.apps -n dev --as=jane
   kubectl auth can-i delete pods -n dev --as=jane
   kubectl auth can-i list pods -n ops --as=jane
   kubectl auth can-i --list -n dev --as=jane
   ```
   You should see `yes`, `yes`, `yes`, `no`, `no`, then a table, roughly:
   ```text Expected output, roughly
   Resources                                       Non-Resource URLs   Resource Names   Verbs
   deployments.apps                                []                  []               [get list watch create update patch delete]
   pods/log                                        []                  []               [get list watch]
   pods                                            []                  []               [get list watch]
   selfsubjectreviews.authentication.k8s.io        []                  []               [create]
   selfsubjectaccessreviews.authorization.k8s.io   []                  []               [create]
   ...
   ```
   How to read it: the top rows are your Role. The `self...` rows and a few non-resource URLs come from built-in ClusterRoles bound to every authenticated user (that's how anyone can ask "who am I?" and "can I?").

4. **Reuse a ClusterRole in one namespace.** The built-in ClusterRole `view` lets you read most things (but not Secrets). Give it to everyone in group `dev`, only in `ops`:
   ```bash
   kubectl -n ops create rolebinding dev-view --clusterrole=view --group=dev $do > rb-dev-view.yaml
   kubectl apply -f rb-dev-view.yaml
   kubectl auth can-i list pods -n ops --as=anyone --as-group=dev
   kubectl auth can-i list pods -n default --as=anyone --as-group=dev
   ```
   You should see `yes` then `no`. A RoleBinding that points at a ClusterRole grants it *only in the binding's namespace*. That's the "template" use of a ClusterRole.

5. **Grant a cluster-scoped resource.** Nodes don't belong to any namespace, so only a ClusterRole plus ClusterRoleBinding can grant them:
   ```bash
   kubectl create clusterrole node-reader --verb=get,list,watch --resource=nodes $do > node-reader.yaml
   echo --- >> node-reader.yaml
   kubectl create clusterrolebinding jane-node-reader --clusterrole=node-reader --user=jane $do >> node-reader.yaml
   kubectl apply -f node-reader.yaml
   kubectl auth can-i list nodes --as=jane
   ```
   `>>` appends to the file instead of overwriting it, and the `---` line separates two objects in one YAML file. You should see both objects created and `yes`.

6. **Break it: the wrong API group.** Edit `role-developer.yaml`, change the second rule's `apiGroups: ["apps"]` to `apiGroups: [""]`, and apply it. You should see it accepted without complaint. Now:
   ```bash
   kubectl auth can-i create deployments.apps -n dev --as=jane
   ```
   You should see `no`. The Role now allows "deployments in the core group", which doesn't exist, so it matches nothing. RBAC never validates resource names. What this teaches: when `can-i` says `no` and the Role "looks right", check the group first. This shows the real group for a resource (look at the `APIVERSION` column, which says `apps/v1`):
   ```bash
   kubectl api-resources | grep deployments
   ```
   Change the rule back to `["apps"]`, apply, and confirm `yes`.

7. **Commit the RBAC manifests.**
   ```bash
   git add . && git commit -m "feat: roles, clusterroles and bindings for jane"
   ```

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

:::details Can a RoleBinding reference a ClusterRole? What scope does the result have?
Yes. The rights apply only inside the RoleBinding's namespace. That's how you reuse one ClusterRole, such as `view`, in many namespaces.
:::

:::details Why does reading logs need a separate `pods/log` rule?
Logs are a subresource with their own permission, so you can grant pod reading without log reading (or the reverse). The same goes for `pods/exec`.
:::

:::details How do you grant access to nodes, and why not with a Role?
A ClusterRole plus a ClusterRoleBinding. Nodes are cluster-scoped, and a Role (or anything granted through a RoleBinding) only covers resources inside a namespace.
:::

:::details jane has two bindings: one allows `get pods`, one doesn't mention pods. Can she get pods?
Yes. RBAC rights add up, and there are no deny rules, so one allowing binding is enough.
:::

### Extra reading (optional)
- [Using RBAC authorization](https://kubernetes.io/docs/reference/access-authn-authz/rbac/) is the full reference, including the built-in ClusterRoles (`view`, `edit`, `admin`, `cluster-admin`).

Docs: rbac a4-authz

## Day 2: A real user with a certificate and a kubeconfig
Goal: Create user `jane` from a certificate signed by the cluster CA, give her a working kubeconfig, and see RBAC apply to her for real.

:::note
**Outside reading needed today: none.** Week 10 Day 4 explained certificates and CAs; today builds on that page.
:::

### Learn (20 min)

#### The problem: Kubernetes has no "add user" button
Yesterday you gave rights to `jane`, but nobody can log in as her. There's no `kubectl create user`, because Kubernetes doesn't store users at all. It trusts an **authenticator** to tell it who someone is. The simplest authenticator, built into every cluster, is the client certificate: anyone who presents a certificate signed by the cluster's CA (and holds its private key) is believed.

#### The name on the passport is the username
Using week 10's passport-office picture: the cluster CA is the passport office, and the API server believes any passport it stamped. Two fields on the passport matter:
- **CN** (Common Name) becomes the **username**. `CN=jane` means user `jane`.
- **O** (Organisation) becomes a **group**. `O=dev` means group `dev`. A certificate can have several O fields, so several groups.

So the certificate *is* the user. Yesterday's RoleBinding for user `jane` and RoleBinding for group `dev` now have something real to match.

#### Getting a certificate signed without touching the CA key
You could sign jane's certificate by hand with `ca.key` from a control plane node, but then the CA's most secret file is in your hands. Kubernetes offers a safer path: the **CertificateSigningRequest** (CSR) API. It works like applying for a passport by post:

```text The CSR flow
1. jane makes a private key and a "request" (a CSR file: her public key + CN + O)   ← key never leaves her
2. an admin submits the request to the API as a CertificateSigningRequest object
3. an admin approves it                      kubectl certificate approve jane
4. the controller manager signs it with the cluster CA and writes the certificate into the object's status
5. you read the certificate out of the status and give it to jane
```

The important fields of the CSR object:

```yaml CertificateSigningRequest, annotated
apiVersion: certificates.k8s.io/v1
kind: CertificateSigningRequest
metadata:
  name: jane                                   # just a name for the request object
spec:
  request: LS0tLS1CRUdJTi...                   # the CSR file, base64-encoded on one line
  signerName: kubernetes.io/kube-apiserver-client   # "sign a CLIENT certificate the API server will trust"
  expirationSeconds: 2592000                   # 30 days (minimum allowed is 600 = 10 minutes)
  usages: ["client auth"]                      # this certificate may only be used to log in as a client
```

#### Taking access away
Kubernetes can't revoke a certificate. Until it expires, it proves "I am jane". So to cut jane off, you **remove her RBAC bindings** (she's still authenticated, but authorised to do nothing), and you keep `expirationSeconds` short so stolen certificates die quickly.

#### A kubeconfig is three lists and a pointer
You've been using kubeconfigs since week 1. Now you'll build one from parts, so here is what's inside:

```yaml A kubeconfig, annotated
apiVersion: v1
kind: Config
clusters:                       # WHERE: API server address + the CA to trust it with
  - name: lab-kubeadm
    cluster:
      server: https://cp.lab:6443
      certificate-authority-data: LS0t...
users:                          # WHO: the credential to present
  - name: jane
    user:
      client-certificate-data: LS0t...
      client-key-data: LS0t...
contexts:                       # a pairing: this user, on this cluster, in this default namespace
  - name: jane@lab-kubeadm
    context: {cluster: lab-kubeadm, user: jane, namespace: dev}
current-context: jane@lab-kubeadm   # which pairing kubectl uses by default
```

`kubectl config set-cluster`, `set-credentials` and `set-context` each write one of those entries; `--embed-certs` copies the file contents in, so the kubeconfig works on its own.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Authenticator | The part of the API server that works out who you are |
| CN / O | Certificate fields that become the username / a group |
| CSR | Certificate signing request: a public key plus a name, asking to be signed |
| CertificateSigningRequest | The Kubernetes object that carries a CSR through approval and signing |
| signerName | Which signer should sign it; `kubernetes.io/kube-apiserver-client` for users |
| `--embed-certs` | Put the certificate contents inside the kubeconfig instead of a file path |

### Do

1. **Make jane's key and request**, outside the repo:
   ```bash
   mkdir -p ~/kubeconfigs && chmod 700 ~/kubeconfigs && cd ~/kubeconfigs
   openssl genrsa -out jane.key 2048
   openssl req -new -key jane.key -subj "/CN=jane/O=dev" -out jane.csr
   openssl req -in jane.csr -noout -subject
   ```
   You should see `subject=CN=jane, O=dev` (older openssl prints `subject=CN = jane, O = dev`).

2. **Submit and approve it through the API**, with a 30-day lifetime:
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
   ```
   The `$(base64 -w0 jane.csr)` is filled in by the shell before kubectl sees the text: it turns the CSR file into one long base64 line. You should see:
   ```text Expected output, roughly
   NAME   AGE   SIGNERNAME                            REQUESTOR          REQUESTEDDURATION   CONDITION
   jane   3s    kubernetes.io/kube-apiserver-client   kubernetes-admin   30d                 Pending
   ```
   `Pending` means waiting for a human. Approve it and read the result:
   ```bash
   kubectl certificate approve jane
   kubectl get csr jane
   kubectl get csr jane -o jsonpath='{.status.certificate}' | base64 -d > jane.crt
   openssl x509 -in jane.crt -noout -subject -issuer -enddate
   ```
   CONDITION becomes `Approved,Issued`. The last command shows `subject=CN=jane, O=dev`, `issuer=CN=kubernetes` (the cluster CA) and an end date 30 days away. If `jane.crt` is empty, the CSR was approved but not yet issued; wait a few seconds and re-run the jsonpath line.

3. **Build a standalone kubeconfig for her.** The `KUBECONFIG` variable makes these `config` commands write to jane's file instead of yours:
   ```bash
   kubectl config view --raw -o jsonpath='{.clusters[?(@.name=="kubernetes")].cluster.certificate-authority-data}' | base64 -d > ca.crt
   export KUBECONFIG=~/kubeconfigs/jane
   kubectl config set-cluster lab-kubeadm --server=https://cp.lab:6443 --certificate-authority=ca.crt --embed-certs
   kubectl config set-credentials jane --client-certificate=jane.crt --client-key=jane.key --embed-certs
   kubectl config set-context jane@lab-kubeadm --cluster=lab-kubeadm --user=jane --namespace=dev
   kubectl config use-context jane@lab-kubeadm
   unset KUBECONFIG
   ```
   Each command prints a one-line confirmation such as `Cluster "lab-kubeadm" set.` **Don't forget the `unset`**: until you run it, every kubectl command in this shell uses jane's file. If the first line gives an empty `ca.crt`, your cluster entry may have a different name. List them with:
   ```bash
   kubectl config get-clusters
   ```

4. **Use it and watch RBAC answer.**
   ```bash
   kubectl --kubeconfig ~/kubeconfigs/jane auth whoami
   kubectl --kubeconfig ~/kubeconfigs/jane get pods
   kubectl --kubeconfig ~/kubeconfigs/jane create deploy app --image=nginx:stable
   kubectl --kubeconfig ~/kubeconfigs/jane get pods -n ops
   kubectl --kubeconfig ~/kubeconfigs/jane delete pod --all
   ```
   You should see:
   ```text Expected output, roughly
   ATTRIBUTE   VALUE
   Username    jane
   Groups      [dev system:authenticated]

   No resources found in dev namespace.
   deployment.apps/app created
   No resources found in ops namespace.
   Error from server (Forbidden): pods "app-7d9c8b6f5-x2k8p" is forbidden: User "jane" cannot delete resource "pods" in API group "" in the namespace "dev"
   ```
   How to read it: `whoami` proves the CN and O became a username and group. Listing `ops` works through the group binding from Day 1 step 4. The 403 message tells you exactly what's missing: user, verb, resource, group and namespace. That sentence is the template for every RBAC fix.

5. **Break it: a certificate with no group.** Make a second certificate, `/CN=jane` with no `O=dev`:
   ```bash
   openssl genrsa -out jane2.key 2048
   openssl req -new -key jane2.key -subj "/CN=jane" -out jane2.csr
   ```
   Submit it as CSR `jane2` (step 2's YAML with the new name and `jane2.csr`), approve it, extract `jane2.crt`, and build `~/kubeconfigs/jane2` exactly as in step 3. Then compare:
   ```bash
   kubectl --kubeconfig ~/kubeconfigs/jane2 get pods -n dev
   kubectl --kubeconfig ~/kubeconfigs/jane2 get pods -n ops
   ```
   You should see the first work (bound to *user* jane) and the second fail with `Forbidden` (that right came from *group* dev). Same person, different passport, different rights. That's the CN and O mapping in action.

6. **Commit a template, never the keys.** `~/kubeconfigs` is outside the repo, so git can't see it. Back in the repo, save the CSR manifest with the `request:` value left empty as a template (you would fill it with the output of `base64 -w0 NAME.csr`):
   ```bash
   cd ~/k8s-lab/phase-03-cluster-admin/week-11
   vim csr-template.yaml
   ```
   Put this in it:
   ```yaml csr-template.yaml
   apiVersion: certificates.k8s.io/v1
   kind: CertificateSigningRequest
   metadata:
     name: NAME
   spec:
     request: ""
     signerName: kubernetes.io/kube-apiserver-client
     expirationSeconds: 2592000
     usages: ["client auth"]
   ```
   Then check that only the template is new, and commit:
   ```bash
   git status
   git add . && git commit -m "feat: csr user template"
   ```

:::details Stuck? Reference for the user without a group
```bash
openssl genrsa -out jane2.key 2048
openssl req -new -key jane2.key -subj "/CN=jane" -out jane2.csr
# first submit CSR jane2 (same YAML as step 2, new name and request), then:
kubectl certificate approve jane2
kubectl get csr jane2 -o jsonpath='{.status.certificate}' | base64 -d > jane2.crt
# build ~/kubeconfigs/jane2 exactly as for jane, then compare
kubectl --kubeconfig ~/kubeconfigs/jane2 get pods -n dev    # allowed: bound to the user jane
kubectl --kubeconfig ~/kubeconfigs/jane2 get pods -n ops    # Forbidden: that came from group dev
```
:::

### Check yourself

:::details Where do the username and groups come from in a client certificate?
The Common Name (CN) is the username; each Organisation (O) is a group.
:::

:::details How do you take access away from a certificate user before the certificate expires?
Delete (or edit) the RoleBindings and ClusterRoleBindings that name the user and their groups. The certificate still authenticates, but it's authorised for nothing. Certificates themselves can't be revoked.
:::

:::details Which signer name issues client certificates for the API server?
`kubernetes.io/kube-apiserver-client`.
:::

:::details "Unauthorized" or "Forbidden": which one means RBAC said no?
Forbidden (403). Unauthorized (401) means the API server couldn't work out who you are at all: an expired, wrong or unsigned certificate.
:::

### Extra reading (optional)
- [Issue a certificate for a Kubernetes API client using a CertificateSigningRequest](https://kubernetes.io/docs/tasks/tls/certificate-issue-client-csr/) is the official version of today.

Docs: csr authn kubeconfig

## Day 3: ServiceAccounts
Goal: Give a pod its own identity with only the API rights it needs, and call the API from inside it.

:::note
**Outside reading needed today: none.**
:::

### Learn (20 min)

#### The problem: programs need ID too
Some programs running *inside* the cluster talk to the API server: a monitoring agent that lists pods, a CI job that creates Deployments, an operator (Day 4). They can't use a person's certificate. They need their own identity, with their own rights, that Kubernetes hands to the pod automatically. That identity is a **ServiceAccount**.

#### The staff badge
A user certificate is a passport: issued once, carried by a person, valid until it expires. A ServiceAccount is more like a **staff badge issued at the door of each shift**:
- The ServiceAccount itself is a real API object in a namespace (`kubectl get sa`), unlike users.
- When a pod starts, the kubelet asks the API server for a **token** for that pod's ServiceAccount and puts it in a file inside the container. The token is a signed note saying "I am ServiceAccount `reporter` in namespace `ops`, running in pod `reporter`".
- The token is **short-lived** and **bound to the pod**: it expires, the kubelet quietly swaps in a fresh one before then, and once the pod is deleted the token stops working.

Where the analogy breaks down: the badge is just a file. Anyone who can read it (for example, by exec-ing into the pod) can use it until it expires. So give each ServiceAccount the smallest set of rights, and don't mount a token at all into pods that never call the API.

#### Usernames and groups for ServiceAccounts
RBAC sees a ServiceAccount as the user `system:serviceaccount:NAMESPACE:NAME`, for example `system:serviceaccount:ops:reporter`, in the groups `system:serviceaccounts` and `system:serviceaccounts:ops`. In a binding you can write it either way:

```yaml A RoleBinding subject for a ServiceAccount
subjects:
  - kind: ServiceAccount     # no apiGroup line for this kind
    name: reporter
    namespace: ops
```

Every namespace has a ServiceAccount called `default`, and every pod that doesn't name one uses it. Out of the box, `default` has no RBAC rights beyond the few every authenticated identity gets (API discovery, "who am I?").

#### What lands inside the pod
```text /var/run/secrets/kubernetes.io/serviceaccount/ inside every pod (unless you opt out)
token       the signed token (a JWT: three base64 parts joined by dots)
ca.crt      the cluster CA, so the pod can trust the API server's certificate
namespace   the pod's namespace, as plain text
```

Inside the cluster, the API server is always reachable at `https://kubernetes.default.svc`. So any pod can call the API with three ingredients: that address, the CA file, and the token in an `Authorization: Bearer` header.

Long ago, tokens were stored forever in Secrets and never expired. Since v1.24 Kubernetes no longer creates those automatically; mounted tokens are "projected" (generated for the pod on demand). One detail that confuses people: when you decode a mounted token, the expiry may be about an hour away, or much later. For compatibility with old client libraries, the API server by default extends the expiry of automatically mounted tokens, while the kubelet still refreshes the file roughly every hour.

```yaml reporter-pod.yaml, annotated
apiVersion: v1
kind: Pod
metadata:
  name: reporter
  namespace: ops
spec:
  serviceAccountName: reporter        # use this identity instead of "default"
  # automountServiceAccountToken: false   # would mean: no token file at all
  containers:
    - name: curl
      image: curlimages/curl:latest   # a tiny image with curl in it
      command: ["sleep", "3600"]      # stay alive for an hour so you can exec in
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| ServiceAccount | An identity for pods, stored as an object in a namespace |
| Token | A signed, expiring note that proves the identity; sent as `Authorization: Bearer ...` |
| Projected token | A token generated for one pod, refreshed by the kubelet, invalid once the pod is gone |
| JWT | JSON Web Token: the token format; the middle part is readable JSON "claims" |
| Audience | Who a token is meant for; the API server rejects tokens meant for someone else |
| `automountServiceAccountToken` | Set to `false` to stop the token being mounted |

### Do
Work in `~/k8s-lab/phase-03-cluster-admin/week-11`.

1. **Create the ServiceAccount and give it narrow rights**: list pods and ConfigMaps in `ops`, nothing else.
   ```bash
   kubectl -n ops create sa reporter
   kubectl -n ops create role reporter --verb=get,list --resource=pods,configmaps
   kubectl -n ops create rolebinding reporter --role=reporter --serviceaccount=ops:reporter
   kubectl auth can-i list pods -n ops --as=system:serviceaccount:ops:reporter
   kubectl auth can-i list secrets -n ops --as=system:serviceaccount:ops:reporter
   ```
   You should see three `created` lines, then `yes` and `no`. Note the `--serviceaccount=NAMESPACE:NAME` form in the binding.

2. **Run a pod as `reporter`.** Type `reporter-pod.yaml` from the annotated version, then:
   ```bash
   kubectl apply -f reporter-pod.yaml
   kubectl -n ops wait --for=condition=Ready pod/reporter --timeout=60s
   kubectl -n ops exec reporter -- ls /var/run/secrets/kubernetes.io/serviceaccount/
   ```
   You should see `ca.crt  namespace  token`.

3. **Call the API from inside the pod.**
   ```bash
   kubectl -n ops exec reporter -- sh -c '
     D=/var/run/secrets/kubernetes.io/serviceaccount
     curl -s --cacert $D/ca.crt -H "Authorization: Bearer $(cat $D/token)" \
       https://kubernetes.default.svc/api/v1/namespaces/ops/pods | grep "\"name\"" | head -5'
   ```
   Read the command: inside the pod, curl the pods list for `ops`, trusting the cluster CA, showing the token as ID. You should see a few lines like `"name": "reporter",`. The pod just listed pods, including itself, using nothing but files Kubernetes put there.

4. **Try something it isn't allowed to do**, and read the answer:
   ```bash
   kubectl -n ops exec reporter -- sh -c '
     D=/var/run/secrets/kubernetes.io/serviceaccount
     curl -s --cacert $D/ca.crt -H "Authorization: Bearer $(cat $D/token)" \
       https://kubernetes.default.svc/api/v1/namespaces/ops/secrets'
   ```
   You should see a JSON `Status` object with `"code": 403` and a message like `secrets is forbidden: User "system:serviceaccount:ops:reporter" cannot list resource "secrets" in API group "" in the namespace "ops"`. Same sentence shape as jane's 403 yesterday: user, verb, resource, group, namespace.

5. **Decode the token's claims** to see what it's bound to. A JWT is `header.claims.signature`; `cut -d. -f2` takes the middle part:
   ```bash
   kubectl -n ops exec reporter -- cat /var/run/secrets/kubernetes.io/serviceaccount/token | cut -d. -f2 | base64 -d 2>/dev/null; echo
   kubectl -n ops create token reporter --duration=10m | cut -d. -f2 | base64 -d 2>/dev/null; echo
   ```
   You should see JSON (possibly missing its last character or two, because JWTs drop base64 padding; that's harmless) roughly like:
   ```text Expected output, roughly
   {"aud":["https://kubernetes.default.svc.cluster.local"],"exp":1797465600,"iat":1765929600,
    "iss":"https://kubernetes.default.svc.cluster.local",
    "kubernetes.io":{"namespace":"ops","pod":{"name":"reporter","uid":"..."},
    "serviceaccount":{"name":"reporter","uid":"..."},"warnafter":1765933207},
    "sub":"system:serviceaccount:ops:reporter"}
   ```
   How to read it: `sub` is the username RBAC sees. The mounted token names the **pod** it belongs to (and, in recent versions, the node); the one from `kubectl create token` has no pod, only the ServiceAccount, and `exp` is ten minutes after `iat` (both are seconds since 1970). `warnafter` on the mounted token marks the point where the API server's compatibility extension starts. To turn a seconds-since-1970 number into a date:
   ```bash
   date -d @1765929600
   ```

6. **Opt out where a pod never calls the API.** Write `no-token.yaml`: a Deployment in `ops` that sets `automountServiceAccountToken: false` in the pod spec (reference below), apply it, and check:
   ```bash
   kubectl apply -f no-token.yaml
   kubectl -n ops rollout status deploy/no-token
   kubectl -n ops exec deploy/no-token -- ls /var/run/secrets/kubernetes.io/
   ```
   You should see `ls: /var/run/secrets/kubernetes.io/: No such file or directory`, and kubectl reports the command exited with code 1. No token file, nothing to steal.

7. **Break it: a typo in the ServiceAccount name.** Create a Deployment whose pods use `serviceAccountName: reportr` (`$do` is the shortcut from Day 1 step 1; set it again if this is a new shell):
   ```bash
   kubectl -n ops create deploy typo --image=nginx:stable $do > typo.yaml
   ```
   Edit `typo.yaml` and add `serviceAccountName: reportr` under the pod template's `spec:` (at the same indent as `containers:`), then:
   ```bash
   kubectl apply -f typo.yaml
   kubectl -n ops get deploy typo
   kubectl -n ops get pods -l app=typo
   kubectl -n ops describe rs -l app=typo | sed -n '/Events/,$p'
   ```
   You should see the Deployment created with `READY 0/1`, **no pods at all**, and on the ReplicaSet an event like `FailedCreate ... error looking up service account ops/reportr: serviceaccount "reportr" not found`. What this teaches: when a Deployment has no pods, the reason is on the ReplicaSet, not the pod (there is no pod to describe). Fix the name to `reporter`, apply, and watch the pod appear. Then clean up:
   ```bash
   kubectl -n ops delete deploy typo
   rm typo.yaml
   ```

8. **Commit.**
   ```bash
   git add . && git commit -m "feat: serviceaccount with least privilege"
   ```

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
kubectl -n ops describe rs -l app=typo                                       # serviceaccount "reportr" not found
```
A bare pod with the same typo is rejected straight away by `kubectl apply`, with the same "not found" message, because there's no ReplicaSet in between to hold the error.
:::

### Check yourself

:::details What's the full username of ServiceAccount `reporter` in namespace `ops`?
`system:serviceaccount:ops:reporter`.
:::

:::details What can the `default` ServiceAccount do out of the box?
Almost nothing: only the basics every authenticated identity gets, such as API discovery and asking "who am I?" or "can I?". It can't list pods or read Secrets unless you bind something to it.
:::

:::details Why are mounted tokens safer now than the old token Secrets?
They're generated per pod, expire and are refreshed automatically, and stop working when the pod is deleted. The old Secret tokens never expired and worked from anywhere until someone deleted the Secret.
:::

:::details A Deployment shows 0/1 and there are no pods. Where do you look?
`kubectl describe rs` for the Deployment's ReplicaSet (or `kubectl get events`). Errors that stop pod creation, such as a missing ServiceAccount or a quota, are recorded there.
:::

### Extra reading (optional)
- [Service accounts](https://kubernetes.io/docs/concepts/security/service-accounts/) explains the token types in more depth.

Docs: sa satask

## Day 4: CRDs and an operator
Goal: Extend the API with your own resource type, then install an operator that does real work with its own custom resources.

:::note
**Outside reading needed today: none.** Step 3 installs cert-manager with Helm using its public chart repository; if that command fails because the repository has moved, the cert-manager website's installation page has the current command.
:::

### Learn (25 min)

#### The problem: Kubernetes only knows the words it was born with
Kubernetes understands Pods, Deployments, Services and a few dozen other kinds. But people want to say things like "I want a TLS certificate for this name, renewed automatically" or "back up this database every night". There's no built-in kind for those. Kubernetes could add every idea anyone ever had, or it could let you add your own kinds. It does the second, in two parts: a **CRD** adds the *word*, and an **operator** adds the *meaning*.

#### Part 1: a CRD adds a new form to the filing cabinet
Think of the API server as a filing office with a cabinet of forms: a Pod form, a Deployment form, and so on. A **CustomResourceDefinition** (CRD) is a new blank form design you hand to the office: "from now on, accept a form called `Backup`, with a `schedule` box (text, must be filled in) and a `retain` box (a number from 1 to 30)".

Once the CRD is installed, the API server treats `Backup` like a built-in kind: `kubectl get backups`, `kubectl explain backup.spec`, RBAC rules, watches, all of it. The filled-in forms are called **custom resources**, stored in etcd like everything else. The rules in the CRD's **schema** are checked on every submission, so a form with `retain: 99` is rejected at the counter.

```yaml crd-backup.yaml, annotated
apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: backups.lab.example.com      # must be exactly <plural>.<group>
spec:
  group: lab.example.com             # the API group: objects will say apiVersion: lab.example.com/v1
  scope: Namespaced                  # each Backup lives in a namespace (or Cluster for cluster-wide)
  names:
    plural: backups                  # kubectl get backups
    singular: backup                 # kubectl get backup
    kind: Backup                     # kind: Backup in YAML
    shortNames: [bk]                 # kubectl get bk
  versions:
    - name: v1
      served: true                   # the API answers for this version
      storage: true                  # this version is the one written to etcd (exactly one must be)
      schema:
        openAPIV3Schema:             # the rules every Backup must follow
          type: object
          properties:
            spec:
              type: object
              required: [schedule]   # a Backup without spec.schedule is rejected
              properties:
                schedule: {type: string}
                retain: {type: integer, minimum: 1, maximum: 30}
      additionalPrinterColumns:      # extra columns for kubectl get
        - name: Schedule
          type: string
          jsonPath: .spec.schedule
```

#### But a form on its own does nothing
Here is the key point: after you file a `Backup`, **nothing happens**. No backup is taken. The API server only stores forms; it doesn't know what "back up" means. Something has to read the forms and act on them.

#### Part 2: an operator is the clerk who processes the forms
An **operator** is a program, usually running as a Deployment in the cluster, that watches one kind of custom resource and does the work it describes. It is a controller, exactly like the ReplicaSet controller from week 1, running the same loop: read the desired state from the form, look at the real world, do the smallest thing that closes the gap, write progress back into the form's `status`, repeat forever.

```text CRD plus operator
you ──kubectl apply──▶ Certificate "demo"  (a custom resource, stored by the API server)
                              │ watched by
                              ▼
                     cert-manager (the operator, a Deployment)
                              │ creates and renews
                              ▼
                     Secret "demo-tls"  (a normal Kubernetes object with the certificate)
```

Your first operator is **cert-manager**. You file a `Certificate` form ("a certificate for `demo.lab.test`, store it in Secret `demo-tls`, signed by this `Issuer`"), and cert-manager makes the key, gets it signed, stores it in the Secret, and renews it before it expires. If you delete the Secret, the loop notices and makes a new one. If you stop cert-manager, the forms are still there but nobody processes them.

For the CKA you need to install CRDs and operators and work with their resources. Writing an operator is out of scope.

#### Words you just met

| Word | Plain meaning |
|---|---|
| CRD | CustomResourceDefinition: teaches the API server a new kind of object |
| Custom resource | One object of that new kind, such as one `Backup` |
| Schema | The validation rules in the CRD (types, required fields, limits) |
| Operator | A controller that watches custom resources and does the real work |
| cert-manager | A popular operator that issues and renews TLS certificates |
| Issuer / ClusterIssuer | cert-manager's resource saying *who* signs certificates (in one namespace / cluster-wide) |

### Do
Work in `~/k8s-lab/phase-03-cluster-admin/week-11`.

1. **Install your CRD and explore it.** Type `crd-backup.yaml` from the annotated version, then:
   ```bash
   kubectl apply -f crd-backup.yaml
   kubectl api-resources | grep lab.example.com
   kubectl explain backup.spec
   ```
   You should see `customresourcedefinition.apiextensions.k8s.io/backups.lab.example.com created`, then a row like `backups   bk   lab.example.com/v1   true   Backup` (name, short name, API version, namespaced, kind), then `explain` listing `retain <integer>` and `schedule <string> -required-`. Kubernetes learned a new word in one command.

2. **File a valid Backup and an invalid one.**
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
   You should see `backup.lab.example.com/nightly created`, then a table with a `SCHEDULE` column showing `0 2 * * *` (that's your printer column). Now the same YAML with `name: bad` and `retain: 99`. You should see something like `The Backup "bad" is invalid: spec.retain: Invalid value: 99: spec.retain in body should be less than or equal to 30`. The schema did its job. Try once more without `schedule:` and read the `Required value` error. Finally, notice that `nightly` has been sitting there and **nothing happened**: no controller, no backup.

3. **Install cert-manager with Helm**, including its CRDs:
   ```bash
   helm repo add jetstack https://charts.jetstack.io && helm repo update
   printf 'crds:\n  enabled: true\n' > cert-manager-values.yaml
   helm install cert-manager jetstack/cert-manager -n cert-manager --create-namespace -f cert-manager-values.yaml
   kubectl -n cert-manager get pods
   kubectl get crd | grep cert-manager.io
   ```
   `crds.enabled` tells the chart to install cert-manager's CRDs as well. You should see three pods become `Running` within a minute or so (`cert-manager`, `cert-manager-cainjector` and `cert-manager-webhook`), and six CRDs such as `certificates.cert-manager.io`, `issuers.cert-manager.io` and `clusterissuers.cert-manager.io`. If pods stay `ContainerCreating`, describe one to see the image pull progress:
   ```bash
   kubectl -n cert-manager describe pod
   ```

4. **Ask the operator for a certificate** and watch it do the work. Save this as `cert-demo.yaml` and apply it:
   ```yaml cert-demo.yaml
   apiVersion: cert-manager.io/v1
   kind: ClusterIssuer
   metadata:
     name: selfsigned
   spec:
     selfSigned: {}              # the simplest signer: each certificate signs itself
   ---
   apiVersion: cert-manager.io/v1
   kind: Certificate
   metadata:
     name: demo
     namespace: dev
   spec:
     secretName: demo-tls        # where cert-manager should put the result
     dnsNames: ["demo.lab.test"]
     issuerRef:
       name: selfsigned
       kind: ClusterIssuer
   ```
   ```bash
   kubectl apply -f cert-demo.yaml
   kubectl -n dev get certificate,secret demo-tls
   kubectl -n dev describe certificate demo | sed -n '/Events/,$p'
   ```
   You should see the Certificate with `READY True`, a Secret `demo-tls` of type `kubernetes.io/tls` with 3 data keys, and events like `Issuing`, `Generated`, `Requested` and `Issued ... The certificate has been successfully issued`. If `kubectl apply` fails with a webhook error, cert-manager's webhook isn't ready yet: wait 30 seconds and apply again.

5. **Break it: take the clerk away.** First, delete the Secret while cert-manager is running:
   ```bash
   kubectl -n dev delete secret demo-tls
   sleep 10; kubectl -n dev get secret demo-tls
   ```
   You should see it back within seconds: the operator's loop noticed. Now stop the operator and do it again:
   ```bash
   kubectl -n cert-manager scale deploy cert-manager --replicas=0
   kubectl -n dev delete secret demo-tls
   sleep 20; kubectl -n dev get secret demo-tls
   kubectl -n cert-manager scale deploy cert-manager --replicas=1
   sleep 30; kubectl -n dev get secret demo-tls
   ```
   You should see `NotFound` while it's scaled to zero, and the Secret back after you scale it up. What this teaches: the Certificate object is only a wish. Without its controller running, nothing makes the wish come true, which is exactly the "CRD without an operator" situation from step 2.

6. **Commit** the CRD, the Backup, the values file and the cert-manager manifests. First save the valid `nightly` Backup YAML from step 2 as `backup-nightly.yaml`, then:
   ```bash
   git add . && git commit -m "feat: custom backup CRD and cert-manager operator"
   ```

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

:::details What does a CRD give you without a controller, and what doesn't it?
It gives you a new API kind: storage in etcd, validation, `kubectl get` and `explain`, RBAC and watches. It doesn't make anything happen; no work is done until a controller acts on the objects.
:::

:::details How does cert-manager know you want a certificate?
It watches `Certificate` objects. When you create one, its control loop sees a Certificate whose Secret doesn't exist (or is about to expire) and issues one.
:::

:::details Which command lists every resource type the cluster serves, including custom ones?
`kubectl api-resources`. (`kubectl get crd` lists only the custom ones.)
:::

:::details You delete a CRD. What happens to the custom resources of that kind?
They're deleted too, because they can't exist without their definition. That's why you never delete an operator's CRDs casually.
:::

### Extra reading (optional)
- [Custom resources](https://kubernetes.io/docs/concepts/extend-kubernetes/api-extension/custom-resources/) and the [operator pattern](https://kubernetes.io/docs/concepts/extend-kubernetes/operator/) are the official concept pages.

Docs: crd crdtask op certmgr

## Day 5: CNI, CSI and CRI, and NFS storage for lab-kubeadm
Goal: Find where each plug-in interface lives on a node, and add the NFS CSI driver as lab-kubeadm's default storage.

:::note
**Outside reading needed today: none.** You used the same NFS CSI driver on K3s in week 6; today puts it on lab-kubeadm.
:::

### Learn (20 min)

#### The problem: Kubernetes doesn't run containers, wire networks or store data
It surprises people, but the kubelet can't start a container, give a pod an IP address or mount a disk by itself. It hands each of those jobs to a separate program through a published **interface**: a fixed set of requests that any compatible program can answer. That's why you can swap containerd for another runtime, Calico for Cilium, or NFS for Ceph, without changing Kubernetes.

Analogy: a wall socket. The kettle maker and the power company never meet; they both just follow the socket standard. Kubernetes has three sockets:

| Interface | Job | Who answers on lab-kubeadm | How the kubelet reaches it |
|---|---|---|---|
| **CRI**, Container Runtime Interface | Start and stop containers, pull images | containerd | gRPC over a Unix socket: `/run/containerd/containerd.sock` |
| **CNI**, Container Network Interface | Give each new pod a network interface and IP | Calico | The runtime runs plug-in programs from `/opt/cni/bin`, configured by `/etc/cni/net.d/` |
| **CSI**, Container Storage Interface | Create, attach and mount volumes | The NFS CSI driver (after today) | gRPC to driver pods, which register on each node |

#### CRI: the kubelet's phone line to containerd
The kubelet is configured with the address of the runtime's socket (`containerRuntimeEndpoint` in `/var/lib/kubelet/config.yaml`, or the older `--container-runtime-endpoint` flag in `/var/lib/kubelet/kubeadm-flags.env`). Every "start this pod" becomes a request down that socket. `crictl`, which you used in week 8, speaks the same CRI language down the same socket. That's why `crictl` still works when the API server is dead: it never talks to the API server at all.

#### CNI: plumbing for each new pod
When containerd creates a pod's sandbox (the network namespace all its containers share), it reads the **first file, in alphabetical order**, in `/etc/cni/net.d/`, and runs the plug-in programs listed there from `/opt/cni/bin`. Calico's file is `10-calico.conflist`. The plug-in creates a virtual cable (a `cali...` interface on the node), gives the pod an IP from `10.244.0.0/16`, and adds a route. Separately, Calico's agent (`calico-node`, a DaemonSet) programs routes between nodes and enforces NetworkPolicy.

If that config file is missing, containerd reports "network not ready", the kubelet marks the node `NotReady`, and new pods on it get stuck in `ContainerCreating`. You'll cause that on purpose.

```text Where the three interfaces live on one node
kubelet ──CRI (gRPC)──▶ /run/containerd/containerd.sock ──▶ containerd
                                                               │ new pod sandbox
                                                               ▼
                                       reads /etc/cni/net.d/10-calico.conflist
                                       runs  /opt/cni/bin/calico  → pod gets eth0 + IP
kubelet ──CSI (gRPC)──▶ /var/lib/kubelet/plugins/<driver>/csi.sock ──▶ CSI node pod (mounts volumes)
```

#### CSI: two halves of a storage driver
A CSI driver usually runs two parts:
- A **controller** (a Deployment, one or two pods for the whole cluster): creates and deletes volumes when PVCs come and go. For NFS, "create a volume" means "make a subfolder on the export".
- A **node plug-in** (a DaemonSet, one pod per node): mounts the volume on the node when a pod there needs it, then the kubelet passes it into the container.

It also registers a `CSIDriver` object (cluster-wide: "this driver exists") and appears in each node's `CSINode` object ("this node has the driver"). A **StorageClass** then says "PVCs of this class go to this driver, with these settings".

```yaml storageclass-nfs.yaml, annotated
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: nfs-csi
  annotations:
    storageclass.kubernetes.io/is-default-class: "true"   # PVCs that name no class get this one
provisioner: nfs.csi.k8s.io          # the CSI driver's name: must match its CSIDriver object
parameters:
  server: 192.168.122.1              # the Rocky host, as seen from the VMs (libvirt default network gateway)
  share: /srv/nfs/kubeadm            # the export; each PVC becomes a subfolder here
reclaimPolicy: Delete                # deleting the PVC deletes its subfolder
volumeBindingMode: Immediate         # create the volume as soon as the PVC appears
allowVolumeExpansion: true
mountOptions: [nfsvers=4.1]
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Interface (CRI, CNI, CSI) | A fixed set of requests that lets Kubernetes use any compatible plug-in |
| gRPC | A way for programs to call each other over a socket |
| Pod sandbox | The network namespace (and a tiny "pause" container) that a pod's containers share |
| `.conflist` | A CNI config file listing the plug-ins to run, in order |
| CSIDriver / CSINode | Objects that say a driver exists / which nodes have it |
| Default StorageClass | The class used by any PVC that doesn't name one |

### Do

1. **Inspect CRI on a worker.**
   ```bash
   ssh lab@worker1
   sudo grep -i -E 'containerRuntimeEndpoint|container-runtime-endpoint' /var/lib/kubelet/config.yaml /var/lib/kubelet/kubeadm-flags.env
   sudo crictl version
   ls -l /run/containerd/
   ```
   You should see one match, something like `/var/lib/kubelet/config.yaml:containerRuntimeEndpoint: unix:///var/run/containerd/containerd.sock` (`/var/run` is a link to `/run`, so both spellings are the same place). `crictl version` prints `RuntimeName: containerd` and its version, and the listing shows `containerd.sock` with an `s` at the start of its permissions, meaning socket.

2. **Inspect CNI on the same node.**
   ```bash
   ls /etc/cni/net.d/ /opt/cni/bin/
   sudo jq '.plugins[].type' /etc/cni/net.d/10-calico.conflist
   ip route | grep -E 'cali|vxlan' | head
   exit
   ```
   You should see `10-calico.conflist` (and `calico-kubeconfig`) in `net.d`, a list of binaries including `calico`, `bandwidth`, `portmap` and `loopback` in `bin`, then the plug-in types, roughly `"calico"`, `"bandwidth"`, `"portmap"`. The routes show one line per local pod, like `10.244.235.130 dev cali1a2b3c4d5e6 scope link`: each is a virtual cable to one pod. If `jq` is missing, install it first with:
   ```bash
   sudo dnf install -y jq
   ```

3. **Break it: take the plumbing away.** On `worker2`, move the CNI config out, then create a pod pinned to that node:
   ```bash
   ssh lab@worker2 'sudo mv /etc/cni/net.d/10-calico.conflist /root/'
   kubectl run nonet --image=nginx:stable --overrides='{"apiVersion":"v1","spec":{"nodeName":"worker2"}}'
   sleep 30; kubectl get pod nonet; kubectl get node worker2
   kubectl describe pod nonet | sed -n '/Events/,$p'
   ```
   Setting `nodeName` skips the scheduler and puts the pod straight onto `worker2`, even if it's unhealthy. You should see the pod stuck in `ContainerCreating`, the node probably `NotReady`, and an event like `FailedCreatePodSandBox ... failed to setup network for sandbox ... cni plugin not initialized` (or a message saying the network plugin isn't ready; wording varies). What this teaches: `ContainerCreating` plus a sandbox or network event points straight at CNI. Put it back and clean up:
   ```bash
   ssh lab@worker2 'sudo mv /root/10-calico.conflist /etc/cni/net.d/'
   sleep 30; kubectl get pod nonet; kubectl get node worker2
   kubectl delete pod nonet
   ```
   The pod should reach `Running` and the node `Ready`. (If you find the file had already reappeared before you moved it back, Calico's installer recreated it; note how quickly in `notes/week-11.md`.)

4. **Export NFS to the VMs.** On the Rocky host (the `libvirt` firewalld zone covers `virbr0`, the VMs' network):
   ```bash
   sudo mkdir -p /srv/nfs/kubeadm
   echo "/srv/nfs/kubeadm 192.168.122.0/24(rw,sync,no_subtree_check,no_root_squash)" | sudo tee /etc/exports.d/kubeadm.exports
   sudo exportfs -rav
   sudo firewall-cmd --permanent --zone=libvirt --add-service=nfs && sudo firewall-cmd --reload
   for h in worker1 worker2; do ssh lab@$h 'sudo dnf install -y -q nfs-utils && sudo setsebool -P virt_use_nfs 1'; done
   ssh lab@worker1 'sudo mount -t nfs4 192.168.122.1:/srv/nfs/kubeadm /mnt && ls -ld /mnt && sudo umount /mnt'
   ```
   You should see `exporting 192.168.122.0/24:/srv/nfs/kubeadm`, `success` twice from firewalld, and the test mount listing a directory. If the mount hangs or says `access denied`, check `sudo exportfs -v` on the host and that the `firewall-cmd` lines used `--zone=libvirt`. `virt_use_nfs` is the SELinux switch that lets containers use NFS-mounted files.

5. **Install the NFS CSI driver and the default StorageClass.** Type `storageclass-nfs.yaml` from the annotated version into `~/k8s-lab/clusters/lab-kubeadm/`, then:
   ```bash
   helm repo add csi-driver-nfs https://raw.githubusercontent.com/kubernetes-csi/csi-driver-nfs/master/charts && helm repo update
   helm --kube-context lab-kubeadm install csi-driver-nfs csi-driver-nfs/csi-driver-nfs -n kube-system --version 4.13.6
   kubectl -n kube-system get pods -l app.kubernetes.io/name=csi-driver-nfs -o wide
   kubectl apply -f ~/k8s-lab/clusters/lab-kubeadm/storageclass-nfs.yaml
   kubectl get csidrivers,csinodes,sc
   ```
   You should see a `csi-nfs-controller` pod and one `csi-nfs-node` pod per node (the two halves from Learn). If the label selector shows nothing, find them by name:
   ```bash
   kubectl -n kube-system get pods | grep csi-nfs
   ```
   Then `nfs.csi.k8s.io` under csidrivers, every node under csinodes, and `nfs-csi (default)` under storageclasses.

   Then make the build script do the same, so a rebuild comes back with storage. Add this at the end of the add-ons stage from week 9, above the final `echo`, and check it with `bash -n infra/build-lab-kubeadm.sh`:
   ```bash
   # NFS CSI driver and the default StorageClass (week 11 Day 5)
   for h in worker1 worker2; do ssh lab@$h 'rpm -q nfs-utils >/dev/null || sudo dnf install -y -q nfs-utils; sudo setsebool -P virt_use_nfs 1'; done
   helm repo add csi-driver-nfs https://raw.githubusercontent.com/kubernetes-csi/csi-driver-nfs/master/charts 2>/dev/null || true
   helm repo update csi-driver-nfs
   helm upgrade --install csi-driver-nfs csi-driver-nfs/csi-driver-nfs -n kube-system --version 4.13.6
   kubectl apply -f ../clusters/lab-kubeadm/storageclass-nfs.yaml
   ```
   `helm upgrade --install` installs the first time and changes nothing after that, so the stage stays safe to run twice. The host's NFS export (step 4) stays a manual step, because the script only touches the VMs. The chart version is pinned so a rebuild gets the driver you tested.

6. **Test it with a shared volume** used by pods on both workers. Save this as `rwx-test.yaml` (in the week-11 folder):
   ```yaml rwx-test.yaml
   apiVersion: v1
   kind: PersistentVolumeClaim
   metadata: {name: shared-test}
   spec:
     accessModes: [ReadWriteMany]       # many pods on many nodes may mount it at once
     resources: {requests: {storage: 1Gi}}
   ---
   apiVersion: v1
   kind: Pod
   metadata: {name: writer}
   spec:
     nodeName: worker1
     containers:
       - name: c
         image: busybox:stable
         command: ["sh", "-c", "echo hello-from-worker1 > /d/f; sleep 3600"]
         volumeMounts: [{name: v, mountPath: /d}]
     volumes: [{name: v, persistentVolumeClaim: {claimName: shared-test}}]
   ---
   apiVersion: v1
   kind: Pod
   metadata: {name: reader}
   spec:
     nodeName: worker2
     containers:
       - name: c
         image: busybox:stable
         command: ["sleep", "3600"]
         volumeMounts: [{name: v, mountPath: /d}]
     volumes: [{name: v, persistentVolumeClaim: {claimName: shared-test}}]
   ```
   ```bash
   kubectl apply -f rwx-test.yaml
   kubectl get pvc shared-test
   kubectl wait --for=condition=Ready pod/writer pod/reader --timeout=120s
   kubectl exec reader -- cat /d/f
   ls /srv/nfs/kubeadm/
   ```
   You should see the PVC `Bound` with STORAGECLASS `nfs-csi` (you didn't name it: the default applied), then `hello-from-worker1` read on `worker2`, and on the host a folder named like `pvc-1a2b3c...`. If a pod stays `ContainerCreating`, run `kubectl describe pod writer` (or `reader`) to see a mount error; the usual causes are the export, the firewalld zone or the SELinux boolean from step 4. Clean up:
   ```bash
   kubectl delete -f rwx-test.yaml
   ```
   The `pvc-...` folder on the host then disappears (reclaim policy `Delete`).

7. **Record and commit.** Add the export line and the firewalld command to `infra/host-nfs.md`, then:
   ```bash
   cd ~/k8s-lab
   git add . && git commit -m "feat: nfs-csi default storage for lab-kubeadm"
   ```

:::details Stuck? Reference ReadWriteMany checks
```bash
kubectl get pvc shared-test                           # Bound, class nfs-csi (the default)
kubectl describe pvc shared-test | sed -n '/Events/,$p'   # ProvisioningSucceeded from nfs.csi.k8s.io
kubectl exec reader -- cat /d/f                       # hello-from-worker1
```
If the PVC stays `Pending`, the StorageClass or the controller pod is the problem. This shows provisioning errors:
```bash
kubectl -n kube-system logs deploy/csi-nfs-controller -c nfs
```
The container name may differ in your chart version; this lists them:
```bash
kubectl -n kube-system get pod -l app=csi-nfs-controller -o jsonpath='{.items[0].spec.containers[*].name}'
```
:::

### Check yourself

:::details The API server is down. Which tool still lists containers on a node, and through which interface?
`crictl`, through CRI: it talks straight to containerd's socket and never needs the API server.
:::

:::details Where does a node find its CNI configuration, and which file wins if there are two?
In `/etc/cni/net.d/`. The first file in alphabetical order wins, which is why names start with numbers like `10-`.
:::

:::details Which two components does a typical CSI driver run, and what does each do?
A controller (a Deployment) that creates and deletes volumes, and a node plug-in (a DaemonSet) that mounts volumes on each node.
:::

:::details A pod is stuck in `ContainerCreating` with a `FailedCreatePodSandBox` event. Which interface do you suspect first?
CNI: the sandbox is where the pod's network is set up. Check `/etc/cni/net.d/` on that node and the Calico pod there.
:::

### Extra reading (optional)
- [Container runtimes](https://kubernetes.io/docs/setup/production-environment/container-runtimes/) and [CSI volumes](https://kubernetes.io/docs/concepts/storage/volumes/#csi) in the official docs.

Docs: cni cri csi csinfs

## Day 6 (weekend): Timed access and extension drills
Goal: Do RBAC, ServiceAccount and CRD tasks against the clock, then merge the week. Allow about 2.5 hours.

:::note
**Outside reading needed today: none.** During the timed tasks you may use kubernetes.io, as in the exam, but try each one first without it.
:::

### Learn (10 min)

#### Speed comes from three habits
1. **Read the scope words first.** Before typing anything, underline the words that decide which objects you need. "In namespace X" means Role plus RoleBinding. "Across the cluster", "every namespace" or a cluster-scoped resource (nodes, namespaces, PersistentVolumes, CRDs) means ClusterRole plus ClusterRoleBinding. "The same rights in several namespaces" means one ClusterRole and a RoleBinding per namespace.
2. **Generate, don't type YAML.** Every RBAC object has a generator: `kubectl create role`, `clusterrole`, `rolebinding`, `clusterrolebinding`, `serviceaccount` and `token`. They're faster and they spell `rbac.authorization.k8s.io` correctly every time.
3. **Always prove it.** Finish every task with `kubectl auth can-i ... --as=...` showing one thing that's allowed and one that isn't. A task you haven't proved is a task you might have got wrong.

#### Generator cheat sheet

```bash Generator cheat sheet (replace the capitals)
# Role
kubectl -n NS create role NAME --verb=get,list --resource=pods,deployments.apps
# ClusterRole
kubectl create clusterrole NAME --verb=get,list --resource=nodes
# Bind to a user (or use --group=G, --serviceaccount=NS:SA, or --clusterrole=CR instead of --role)
kubectl -n NS create rolebinding NAME --role=R --user=U
# Cluster-wide binding
kubectl create clusterrolebinding NAME --clusterrole=CR --user=U
# Test (add --as-group=G, or use --as=system:serviceaccount:NS:SA)
kubectl auth can-i VERB RESOURCE -n NS --as=U
```

Resources in a named API group are written `resource.group` in `--resource`, for example `deployments.apps`, so the generator puts the right group in the rule.

### Do

1. **Timed tasks.** For each: start a timer, do it, prove it, stop the timer, then open the worked answer and compare. Use a fresh namespace `ci`. Create it with:
   ```bash
   kubectl create ns ci
   ```
   To get a clean slate between attempts, delete and re-create it:
   ```bash
   kubectl delete ns ci
   ```

   - **Task 1 (4 min):** Create ServiceAccount `deployer` in `ci`. It may create, update and delete Deployments in `ci` only. Prove it can create one and can't delete pods.
   - **Task 2 (4 min):** Group `auditors` must be able to read (get, list, watch) every Secret in the cluster. Prove it with `--as-group`.
   - **Task 3 (8 min):** Create user `bob` with a certificate (CN `bob`), approve it through the CSR API, build a kubeconfig at `/tmp/bob.kubeconfig`, and give him `view` in namespace `ci`.
   - **Task 4 (5 min):** A pod in `ci` gets 403 when listing ConfigMaps. Find which ServiceAccount it uses and fix its access without changing the pod. (Set it up first with the setup block below, without reading the answer.)
   - **Task 5 (5 min):** List every CRD installed by cert-manager, and print the `spec.secretName` of every Certificate in the cluster.
   - **Task 6 (3 min):** Which CNI plug-in configuration is the container runtime using on `worker1`? Give the file name.

   Setup for task 4 (run it, don't study it):
   ```bash
   kubectl -n ci create sa builder
   kubectl -n ci run cm-reader --image=bitnami/kubectl:latest --overrides='{"apiVersion":"v1","spec":{"serviceAccountName":"builder"}}' --command -- sleep 3600
   kubectl -n ci exec cm-reader -- kubectl get configmaps    # Forbidden
   ```
   (`--command` matters: this image's entrypoint is `kubectl` itself, so without it the pod would run `kubectl sleep 3600` and crash. If the image isn't available, any image with `kubectl` in it works; or skip the exec and use `kubectl auth can-i` to see the 403.)

2. **Turn them into drills.** Write each task into `drills/rbac/NN-name.md` and its worked answer into `drills/solutions/rbac/NN-name.md`. Add one break/fix scenario for week 12: `drills/breakfix/sa-missing.md`, "a Deployment whose pods never appear because its ServiceAccount doesn't exist" (you met it on Day 3; the clue is on the ReplicaSet).

3. **Write up, commit, push, open a pull request and merge.** In `notes/week-11.md`: your time for each task, the slowest one and why. Then:
   ```bash
   cd ~/k8s-lab
   git add . && git commit -m "drill: rbac and extension tasks" && git push -u origin phase-03/week-11-rbac-extensions
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```
   You should see a pull request URL, then the merge. Make sure `git status` showed no key, certificate or kubeconfig before you committed.

:::details Worked answer: task 1 (ServiceAccount, one namespace)
Scope words: "in `ci` only", so Role plus RoleBinding. Include `get` and `list` too: most tools read before they write.
```bash
kubectl -n ci create sa deployer
kubectl -n ci create role deployer --verb=create,update,delete,get,list --resource=deployments.apps
kubectl -n ci create rolebinding deployer --role=deployer --serviceaccount=ci:deployer
kubectl auth can-i create deployments -n ci --as=system:serviceaccount:ci:deployer   # yes
kubectl auth can-i delete pods -n ci --as=system:serviceaccount:ci:deployer          # no
```
:::

:::details Worked answer: task 2 (group, every namespace)
Scope words: "every Secret in the cluster", so ClusterRole plus ClusterRoleBinding. A RoleBinding would cover one namespace only.
```bash
kubectl create clusterrole secret-reader --verb=get,list,watch --resource=secrets
kubectl create clusterrolebinding auditors --clusterrole=secret-reader --group=auditors
kubectl auth can-i list secrets -A --as=someone --as-group=auditors     # yes
kubectl auth can-i delete secrets -A --as=someone --as-group=auditors   # no
```
:::

:::details Worked answer: task 3 (certificate user)
The Day 2 flow with `bob` and no group, then the built-in `view` ClusterRole bound in one namespace.
```bash
cd /tmp
openssl genrsa -out bob.key 2048
openssl req -new -key bob.key -subj "/CN=bob" -out bob.csr
cat <<EOF | kubectl apply -f -
apiVersion: certificates.k8s.io/v1
kind: CertificateSigningRequest
metadata: {name: bob}
spec:
  request: $(base64 -w0 bob.csr)
  signerName: kubernetes.io/kube-apiserver-client
  usages: ["client auth"]
EOF
kubectl certificate approve bob
kubectl get csr bob -o jsonpath='{.status.certificate}' | base64 -d > bob.crt
kubectl config view --raw -o jsonpath='{.clusters[?(@.name=="kubernetes")].cluster.certificate-authority-data}' | base64 -d > ca.crt
kubectl --kubeconfig /tmp/bob.kubeconfig config set-cluster lab-kubeadm --server=https://cp.lab:6443 --certificate-authority=ca.crt --embed-certs
kubectl --kubeconfig /tmp/bob.kubeconfig config set-credentials bob --client-certificate=bob.crt --client-key=bob.key --embed-certs
kubectl --kubeconfig /tmp/bob.kubeconfig config set-context bob --cluster=lab-kubeadm --user=bob --namespace=ci
kubectl --kubeconfig /tmp/bob.kubeconfig config use-context bob
kubectl -n ci create rolebinding bob-view --clusterrole=view --user=bob
kubectl --kubeconfig /tmp/bob.kubeconfig get pods           # works (an empty list is fine)
kubectl --kubeconfig /tmp/bob.kubeconfig get pods -n dev    # Forbidden
```
`--kubeconfig` on the `config` commands does the same job as `export KUBECONFIG` on Day 2, without the risk of forgetting to `unset`. Delete `/tmp/bob.*` and `/tmp/ca.crt` afterwards.
:::

:::details Worked answer: task 4 (find the ServiceAccount, fix the access)
The pod's identity is in its spec. Fix the access, not the pod.
```bash
kubectl -n ci get pod cm-reader -o jsonpath='{.spec.serviceAccountName}'; echo   # builder
kubectl -n ci create role cm-read --verb=get,list --resource=configmaps
kubectl -n ci create rolebinding cm-read --role=cm-read --serviceaccount=ci:builder
kubectl auth can-i list configmaps -n ci --as=system:serviceaccount:ci:builder   # yes
kubectl -n ci exec cm-reader -- kubectl get configmaps                           # now lists kube-root-ca.crt
```
RBAC changes apply to the next request; the pod doesn't need restarting.
:::

:::details Worked answer: task 5 (CRDs and custom resources)
CRDs are cluster-scoped objects, so `kubectl get crd` lists them; the resources they define are queried like any other kind.
```bash
kubectl get crd -o name | grep cert-manager.io
kubectl get certificates -A -o jsonpath='{range .items[*]}{.metadata.namespace}/{.metadata.name}: {.spec.secretName}{"\n"}{end}'
```
You should see six CRDs and a line `dev/demo: demo-tls`. The `range ... end` loop prints one line per item.
:::

:::details Worked answer: task 6 (which CNI config)
The runtime uses the first file in alphabetical order in `/etc/cni/net.d/`.
```bash
ssh lab@worker1 'ls /etc/cni/net.d/'     # 10-calico.conflist  calico-kubeconfig
```
The answer is `10-calico.conflist`. `calico-kubeconfig` isn't a CNI config (only files ending in `.conf`, `.conflist` or `.json` count); it's the credential the Calico plug-in uses to talk to the API.
:::

### Check yourself

:::details Which task needed a ClusterRole, and why?
Task 2, because it covers Secrets in every namespace. Task 3 also *used* a ClusterRole (`view`), but bound it with a RoleBinding, so the rights only apply in `ci`.
:::

:::details How did you prove each grant worked?
With `kubectl auth can-i` showing one `yes` and one `no` for the subject (`--as`, `--as-group` or `--as=system:serviceaccount:...`), or by using the real credential (bob's kubeconfig, the pod's token).
:::

:::details What would you check first if a user's kubeconfig gets "Unauthorized" rather than "Forbidden"?
Authentication, not RBAC: is the certificate expired (check with the command below), signed by this cluster's CA, and paired with the right key? Does the kubeconfig point at this cluster with this cluster's CA (a rebuilt cluster has a new CA)?
```bash
openssl x509 -in jane.crt -noout -enddate
```
:::

Docs: rbac csr sa crd
