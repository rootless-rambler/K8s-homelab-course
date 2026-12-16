---
week: 16
phase: 5
title: Install Istio and send first traffic
short: Install and first traffic
cluster: lab-kubeadm
branch: phase-05/week-16-istio-install
summary: Install Istio in ambient mode with `istioctl` and again with Helm. Install the Gateway API CRDs, deploy the Bookinfo sample, enrol a namespace in the mesh, and send traffic through an ingress gateway.
lede: You install Istio's ambient data plane on lab-kubeadm twice, once with istioctl and once with Helm, put Bookinfo behind a Gateway API ingress, enrol it in the mesh without restarting a pod, and add your first waypoint proxy.
links: amb ambgs ambhelm book
---
Istio 1.32 is current (1.32.1 at the time of writing; 1.31 and 1.30 are also still supported). Use the newest 1.32 patch release from the Istio site wherever this page says `ISTIO_VERSION`, and copy the Gateway API version from the Istio docs for your release rather than from here.

### What you'll have by Sunday
- MetalLB giving LoadBalancer addresses from 192.168.122.200 to .220 on the libvirt network.
- Istio ambient (istiod, istio-cni, ztunnel) installed from Helm values in `clusters/lab-kubeadm/istio/`.
- Bookinfo in namespace `default`, reachable through a Gateway API ingress, enrolled in ambient, with a waypoint.

## Day 1: Mesh concepts and cluster prep
Goal: Know what each Istio component does before you install it, and give lab-kubeadm LoadBalancer addresses and the istioctl CLI.

### Learn (30 min)
- A service mesh moves encryption, identity, retries, routing and telemetry out of applications and into infrastructure, so every service gets them the same way without code changes.
- `istiod` is the control plane. It watches Kubernetes and Istio resources, runs a certificate authority that issues each workload an identity based on its ServiceAccount, and pushes configuration to the data plane.
- Ambient mode's data plane has two layers. `ztunnel` is a per-node DaemonSet that captures traffic from enrolled pods and carries it as mutual TLS over HBONE (HTTP CONNECT tunnels on port 15008): that's identity, encryption and L4 policy. A waypoint is an optional Envoy proxy, deployed per namespace or per service, that adds L7 features: HTTP routing, retries, fault injection and L7 authorisation.
- `istio-cni` is a node agent that sets up traffic redirection inside each enrolled pod's network namespace. That's why pods join the mesh without sidecars or restarts.
- Bare-metal clusters have no cloud load balancer, so a Gateway's LoadBalancer Service stays Pending. MetalLB fills that gap by answering ARP for a pool of addresses on the local network.
- **How to learn this:**
  - **Anchor:** istiod is the brain and certificate authority, ztunnel is L4 per node, a waypoint is L7 per namespace, MetalLB supplies the addresses.
  - **Inspect or break:** `kubectl get svc lbtest` sits at `<pending>` until the pool exists; `istioctl x precheck` shows what your cluster lacks.
  - **Recall:** Close the page and draw the four pieces with one job under each.
  - **Log and link:** Log any firewall or address-range surprise in `notes/mistakes.md`. Day 2 installs the pieces you have just named.
- **Tutorial (optional):** [Overview](https://istio.io/latest/docs/ambient/overview/). Go to: How it works. Why: gives the project's own short account of ztunnel, waypoints and HBONE to set beside your component notes. About 10 min.

### Do
1. Start the branch and check the cluster is healthy:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-05/week-16-istio-install
   kubectl config use-context lab-kubeadm
   kubectl get nodes; infra/verify.sh
   mkdir -p clusters/lab-kubeadm/metallb clusters/lab-kubeadm/istio
   ```
2. Open MetalLB's memberlist port on the workers and install MetalLB (look up the current release on its site):
   ```bash
   for h in worker1 worker2; do ssh lab@$h 'sudo firewall-cmd --permanent --add-port=7946/tcp --add-port=7946/udp && sudo firewall-cmd --reload'; done
   METALLB=v0.16.2     # current MetalLB release when this was written; check the releases page
   kubectl apply -f https://raw.githubusercontent.com/metallb/metallb/$METALLB/config/manifests/metallb-native.yaml
   kubectl -n metallb-system wait pod --all --for=condition=Ready --timeout=180s
   ```
3. Give it an address pool on the libvirt network, outside the addresses your VMs use:
   ```yaml clusters/lab-kubeadm/metallb/pool.yaml
   apiVersion: metallb.io/v1beta1
   kind: IPAddressPool
   metadata:
     name: lab
     namespace: metallb-system
   spec:
     addresses:
       - 192.168.122.200-192.168.122.220
   ---
   apiVersion: metallb.io/v1beta1
   kind: L2Advertisement
   metadata:
     name: lab
     namespace: metallb-system
   spec:
     ipAddressPools: [lab]
   ```
   ```bash
   kubectl apply -f clusters/lab-kubeadm/metallb/pool.yaml
   kubectl create deploy lbtest --image=nginx:stable && kubectl expose deploy lbtest --type=LoadBalancer --port=80
   kubectl get svc lbtest; curl -s -o /dev/null -w '%{http_code}\n' http://$(kubectl get svc lbtest -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
   kubectl delete deploy,svc lbtest
   ```
   The libvirt DHCP pool also covers .200 to .220. Your VMs use reservations, so there's no clash in this lab; on a shared network you'd shrink the DHCP range.
4. Download Istio on the Rocky host and put `istioctl` on your path:
   ```bash
   cd ~ && curl -L https://istio.io/downloadIstio | ISTIO_VERSION=1.32.1 sh -     # use the current 1.32 patch
   sudo install ~/istio-1.32.*/bin/istioctl /usr/local/bin/
   istioctl version --remote=false
   istioctl x precheck
   ```
5. Read the platform prerequisites page in the Istio docs. On Rocky, if `istio-cni` or `ztunnel` later log iptables or nftables errors, the fix is usually there (kernel modules to load, or an nftables option in newer releases).
6. Commit: `cd ~/k8s-lab && git add clusters && git commit -m "feat: metallb pool for lab-kubeadm"`.

**Break/fix.** Before you create the address pool, expose a test Deployment as `type=LoadBalancer` and diagnose why it has no address.

:::details Break/fix answer (try it first)
`kubectl get svc` shows `EXTERNAL-IP <pending>`. `kubectl -n metallb-system get pods` shows MetalLB running but with no `IPAddressPool`, so it has nothing to hand out. Apply `pool.yaml` and the address appears. If the pool exists but the address is unreachable, check the `L2Advertisement` and the memberlist port 7946 on the workers.
:::

### Check yourself
- Which Istio component issues workload certificates, and what identity do they carry?
- In ambient mode, what does ztunnel do and what does a waypoint add?
- Why does a Gateway's Service stay Pending on lab-kubeadm without MetalLB?

Docs: what arch amb metallb plat

## Day 2: Install ambient with istioctl and deploy Bookinfo
Goal: A working ambient install, the Gateway API CRDs, and Bookinfo reachable through an ingress Gateway.

### Learn (20 min)
- `istioctl install --set profile=ambient` installs istiod, istio-cni and ztunnel. Profiles are preset configurations; `istioctl profile dump ambient` shows what's in one.
- Istio implements the Kubernetes Gateway API, and ambient's waypoints are Gateway API objects. The Gateway API CRDs aren't part of Kubernetes itself, so you install them (the standard channel) from the version the Istio docs name.
- Bookinfo is four microservices: `productpage` calls `details` and `reviews`; `reviews` v2 and v3 call `ratings`. Three versions of `reviews` make it ideal for routing labs.
- A Gateway with `gatewayClassName: istio` makes Istio deploy an Envoy ingress proxy and a LoadBalancer Service named `<gateway>-istio`.
- **How to learn this:**
  - **Anchor:** `istioctl install` puts istiod (Deployment) plus istio-cni and ztunnel (DaemonSets) in `istio-system`; a Gateway object makes Istio build you an ingress proxy.
  - **Inspect or break:** `kubectl -n istio-system get pods -o wide` (one ztunnel per node) and `kubectl get httproute bookinfo -o yaml` status conditions after you break the port.
  - **Recall:** From memory, say which object you applied to get an ingress and which Service Istio created for it.
  - **Log and link:** Log a stuck Gateway or Pending Service in `notes/mistakes.md`. Day 3 puts these pods into the mesh.

### Do
1. Install the Gateway API CRDs if they're not there (take `GW` from the Istio docs for 1.32), then install ambient:
   ```bash
   GW=v1.7.0       # the version the Istio 1.32 docs name; check the docs for your release
   kubectl get crd gateways.gateway.networking.k8s.io &>/dev/null || \
     kubectl apply --server-side -f https://github.com/kubernetes-sigs/gateway-api/releases/download/$GW/standard-install.yaml
   istioctl install --set profile=ambient --skip-confirmation
   kubectl -n istio-system get pods -o wide
   kubectl -n istio-system get ds
   ```
2. Look at what was installed and where: `istiod` (Deployment), `istio-cni-node` and `ztunnel` (DaemonSets, one pod per node). Read `kubectl -n istio-system logs ds/ztunnel | head -20`.
3. Deploy Bookinfo from the release folder, then its Gateway API ingress:
   ```bash
   cd ~/istio-1.32.*
   kubectl apply -f samples/bookinfo/platform/kube/bookinfo.yaml
   kubectl apply -f samples/bookinfo/platform/kube/bookinfo-versions.yaml
   kubectl wait pod --all --for=condition=Ready --timeout=300s
   kubectl apply -f samples/bookinfo/gateway-api/bookinfo-gateway.yaml
   kubectl get gateway bookinfo-gateway
   GWIP=$(kubectl get svc bookinfo-gateway-istio -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
   curl -s http://$GWIP/productpage | grep -o '<title>.*</title>'
   ```
4. Refresh the product page in a loop and watch the reviews section change between versions (no stars, black stars, red stars):
   ```bash
   for i in $(seq 10); do curl -s http://$GWIP/productpage | grep -c 'glyphicon-star' ; done
   ```
5. Break it on purpose: change the HTTPRoute's backend port from 9080 to 9081 with `kubectl edit httproute bookinfo`. Read the route's status conditions and run `istioctl analyze`. Put it back.
6. Copy the Bookinfo manifests you used into `apps/bookinfo/base/` with a `kustomization.yaml`, so the app lives in your repo from now on. Commit: `cd ~/k8s-lab && git add apps && git commit -m "feat: bookinfo app and gateway"`.

**Break/fix.** Step 5 above: the HTTPRoute backend port set to 9081. Predict the status condition before you look.

:::details Break/fix answer (try it first)
The route's `ResolvedRefs` or `Accepted` condition reports the backend problem and `curl` through the gateway returns 500 or 503. `istioctl analyze` flags the reference to a port the Service does not expose. Restore 9080 and the product page returns.
:::

### Check yourself
- Which object did you create to get an ingress proxy, and what did Istio create in response?
- Why install the Gateway API CRDs separately?
- Which Bookinfo service calls `ratings`?

Docs: ambgs book igw gwapi

## Day 3: Enrol Bookinfo in the mesh
Goal: Add Bookinfo to the ambient mesh with one label, and prove its traffic is now mutual TLS through ztunnel.

### Learn (20 min)
- Labelling a namespace `istio.io/dataplane-mode=ambient` enrols every pod in it. istio-cni redirects the pods' traffic to the node's ztunnel immediately; no restart, no sidecar.
- Between enrolled pods, ztunnel wraps traffic in HBONE with mutual TLS. Each side proves its SPIFFE identity, for example `spiffe://cluster.local/ns/default/sa/bookinfo-productpage`.
- `istioctl ztunnel-config workloads` lists what each ztunnel knows about and whether each workload is captured (`HBONE`) or not (`TCP`). `istioctl ztunnel-config certificates` shows the certificates ztunnel holds for local workloads.
- A pod outside the mesh can still call an enrolled pod in plain text unless a policy says otherwise. That's week 17's job.
- **How to learn this:**
  - **Anchor:** One namespace label moves pods into ambient: istio-cni redirects, ztunnel wraps in HBONE mTLS, nothing restarts.
  - **Inspect or break:** `istioctl ztunnel-config workloads` (HBONE or TCP per workload) before and after the label, and `istioctl ztunnel-config certificates`.
  - **Recall:** Say what a SPIFFE ID looks like and where its three parts come from.
  - **Log and link:** Log any pod you expected to be captured that stayed `TCP`. Day 4 reinstalls the same mesh from Helm.
- **Tutorial (optional):** [Secure and visualize the application](https://istio.io/latest/docs/ambient/getting-started/secure-and-visualize/). Go to: Add Bookinfo to the mesh. Why: shows the same one-label enrolment and then the Kiali view of the secured traffic. About 15 min.

### Do
1. Deploy a client outside the mesh and one inside, using the sample `curl` app:
   ```bash
   cd ~/istio-1.32.*
   kubectl create ns outside
   kubectl -n outside apply -f samples/curl/curl.yaml
   kubectl apply -f samples/curl/curl.yaml       # in default, which you're about to enrol
   ```
2. Before enrolling, list what ztunnel sees:
   ```bash
   istioctl ztunnel-config workloads | head -20
   ```
3. Enrol the namespace and check again: the protocol column switches to HBONE for `default`, with no pod restarts:
   ```bash
   kubectl label namespace default istio.io/dataplane-mode=ambient
   kubectl get pods        # same pod ages as before
   istioctl ztunnel-config workloads | grep -E 'default|NAMESPACE'
   istioctl ztunnel-config certificates | head
   ```
4. Generate traffic and find it in ztunnel's logs, with source and destination identities:
   ```bash
   kubectl exec deploy/curl -- curl -s http://productpage:9080/productpage | grep -o '<title>.*</title>'
   kubectl -n istio-system logs ds/ztunnel --since=1m | grep -E 'src.identity|dst.identity' | tail -3
   ```
5. Call `productpage` from the `outside` namespace. It still works, in plain text. Write that down: you'll lock it in week 17.
6. Break it on purpose: remove the label (`kubectl label namespace default istio.io/dataplane-mode-`). Traffic still flows, now outside the mesh; ztunnel shows TCP again. Put the label back.
7. Add the namespace label to `apps/bookinfo/base/` (a `namespace.yaml` with the label, or a Kustomize patch) and commit: `git add apps && git commit -m "feat: enrol bookinfo in ambient"`.

**Break/fix.** Step 6 above: remove the `istio.io/dataplane-mode` label. Predict what `ztunnel-config workloads` shows afterwards.

:::details Break/fix answer (try it first)
Traffic still flows, because ambient is opt-in and plain Kubernetes networking carries on. The workloads show protocol `TCP` instead of `HBONE`, so no mTLS and no L4 identity policy apply. Re-apply the label and no restart is needed.
:::

### Check yourself
- Why didn't the pods restart when you labelled the namespace?
- What SPIFFE identity does `productpage` have, and where does it come from?
- Is traffic from a non-mesh pod to an enrolled pod encrypted? Allowed?

Docs: ambgs amb isec ambdata

## Day 4: Reinstall with Helm, from values in git
Goal: Remove the istioctl install and reinstall the same thing with Helm, from values files you commit.

### Learn (20 min)
- Istio publishes Helm charts: `base` (CRDs and cluster roles), `istiod`, `cni`, `ztunnel` and `gateway`. Installing them in that order with `profile=ambient` gives the same result as `istioctl install --set profile=ambient`.
- Helm installs are easier to manage from git and with GitOps tools (phase 7), and they make canary upgrades with revisions straightforward (week 21).
- `istioctl uninstall --purge` removes an istioctl install. Bookinfo keeps running in the meantime, but traffic is no longer meshed until ztunnel returns.
- **How to learn this:**
  - **Anchor:** istioctl and Helm give the same ambient install, but Helm's values live in git, so the install becomes repeatable.
  - **Inspect or break:** `helm list -n istio-system`, `helm get values`, and the pod states when ztunnel starts before istio-cni.
  - **Recall:** List the Helm releases in install order and why that order matters.
  - **Log and link:** Log the order mistake in `notes/mistakes.md`. Day 5 adds the first L7 piece on top of this install.
- **Tutorial (optional):** [Install with Helm](https://istio.io/latest/docs/ambient/install/helm/). Go to: Verify the installation. Why: gives the project's chart order and its checks, to compare with your values files. About 15 min.

### Do
1. Uninstall and confirm the namespace is clean (the Bookinfo pods stay up):
   ```bash
   istioctl uninstall --purge -y
   kubectl -n istio-system get all
   ```
2. Write values files in the repo. Keep them small: only what differs from the chart defaults.
   ```yaml clusters/lab-kubeadm/istio/istiod-values.yaml
   profile: ambient
   ```
   ```yaml clusters/lab-kubeadm/istio/cni-values.yaml
   profile: ambient
   ```
   ```yaml clusters/lab-kubeadm/istio/ztunnel-values.yaml
   {}
   ```
3. Install the charts in order, pinned to the same version as your istioctl:
   ```bash
   cd ~/k8s-lab/clusters/lab-kubeadm/istio
   V=1.32.1      # your Istio version
   helm repo add istio https://istio-release.storage.googleapis.com/charts && helm repo update
   helm install istio-base istio/base -n istio-system --create-namespace --version $V --wait
   helm install istiod istio/istiod -n istio-system --version $V -f istiod-values.yaml --wait
   helm install istio-cni istio/cni -n istio-system --version $V -f cni-values.yaml --wait
   helm install ztunnel istio/ztunnel -n istio-system --version $V -f ztunnel-values.yaml --wait
   helm list -n istio-system
   ```
4. Check that Bookinfo is meshed again without touching it: `istioctl ztunnel-config workloads | grep default` and a request through the gateway.
5. Write `clusters/lab-kubeadm/istio/install.sh` that runs step 3 with the version in one variable, and `uninstall.sh` that removes the releases in reverse order.
6. Break it on purpose: install `ztunnel` before `istio-cni` on a test run (uninstall both first). Watch what the pods report, and note in `notes/week-16.md` why the order matters.
7. Commit: `git add . && git commit -m "feat: istio ambient from helm values"`.

**Break/fix.** Step 6 above: install ztunnel before istio-cni. Predict which pods fail.

:::details Break/fix answer (try it first)
ztunnel starts but cannot capture traffic because istio-cni has not yet configured redirection; enrolled pods lose or bypass the mesh and ztunnel logs report errors. The correct order is base, istiod, cni, ztunnel. Reinstall in order.
:::

### Check yourself
- Which chart installs the Istio CRDs?
- Why did Bookinfo keep serving during the uninstall?
- What's the advantage of Helm over istioctl once GitOps arrives?

Docs: ambhelm helm

## Day 5: Your first waypoint
Goal: Add a waypoint proxy for the Bookinfo namespace and see L7 behaviour appear.

### Learn (20 min)
- ztunnel only understands L4: connections, identities and ports. Anything that needs HTTP (paths, headers, methods, retries, weighted routing) needs a waypoint.
- `istioctl waypoint apply -n NS --enroll-namespace` creates a Gateway of class `istio-waypoint` named `waypoint` and labels the namespace `istio.io/use-waypoint=waypoint`, so traffic to services in it goes through the waypoint.
- A waypoint can serve a whole namespace or one service (`istio.io/use-waypoint` on the Service). Traffic only passes through the destination's waypoint, so the source doesn't need one.
- Waypoints add a hop and cost resources, so you add them only where you need L7 features.
- **How to learn this:**
  - **Anchor:** ztunnel = L4 per node, waypoint = L7 per namespace or Service; HTTP rules need a waypoint at the destination.
  - **Inspect or break:** `istioctl waypoint list`, `kubectl logs deploy/waypoint`, and `istioctl analyze` after you remove `istio.io/use-waypoint`.
  - **Recall:** Explain without notes why an HTTPRoute silently does nothing when no waypoint is attached.
  - **Log and link:** Log the silent no-op in `notes/mistakes.md`. Day 6 rebuilds everything from git.
- **Tutorial (optional):** [Configure waypoint proxies](https://istio.io/latest/docs/ambient/usage/waypoint/). Go to: Deploy a waypoint proxy. Why: covers the traffic types a waypoint handles and how services and pods are attached to one. About 20 min.

### Do
1. Create the waypoint and enrol the namespace in it:
   ```bash
   istioctl waypoint apply -n default --enroll-namespace --wait
   kubectl get gateway waypoint
   kubectl get pods -l gateway.networking.k8s.io/gateway-name=waypoint
   kubectl get ns default --show-labels
   istioctl waypoint list -n default
   ```
2. Send requests and see them in the waypoint's access log and statistics:
   ```bash
   for i in $(seq 5); do kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://productpage:9080/productpage; done
   kubectl logs deploy/waypoint --tail=5
   ```
3. Prove L7 now works with a header-based HTTPRoute: requests with `end-user: jason` go to `reviews-v2`, everything else to `reviews-v1`. Write `reviews-route.yaml` with `parentRefs` pointing at the `reviews` Service (port 9080). Test with and without the header.
4. Break it on purpose: remove the waypoint enrolment from the namespace (`kubectl label ns default istio.io/use-waypoint-`). The HTTPRoute is still there but has no effect: L4-only traffic can't apply HTTP rules. Check `istioctl analyze` for a warning, then re-enrol.
5. Save the waypoint as a manifest (`kubectl get gateway waypoint -o yaml`, cleaned up) in `apps/bookinfo/base/waypoint.yaml` along with the route, and commit: `git add apps && git commit -m "feat: bookinfo waypoint and header route"`.

:::details Stuck? Reference solution (write yours first)
```yaml reviews-route.yaml
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: reviews
  namespace: default
spec:
  parentRefs:
    - group: ""
      kind: Service
      name: reviews
      port: 9080
  rules:
    - matches:
        - headers:
            - name: end-user
              value: jason
      backendRefs:
        - name: reviews-v2
          port: 9080
    - backendRefs:
        - name: reviews-v1
          port: 9080
```
```yaml apps/bookinfo/base/waypoint.yaml
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: waypoint
  namespace: default
  labels:
    istio.io/waypoint-for: service
spec:
  gatewayClassName: istio-waypoint
  listeners:
    - name: mesh
      port: 15008
      protocol: HBONE
```
:::

### Check yourself
- Why does an HTTPRoute on a Service need a waypoint in ambient mode?
- Whose waypoint does traffic pass through: the source's or the destination's?
- What does `--enroll-namespace` do besides creating the Gateway?

Docs: wp igw gwhttp

## Day 6 (weekend): Rebuild the mesh from git
Goal: Wipe Istio and Bookinfo from lab-kubeadm and bring them back from the repo only, then merge the week. Allow about 2.5 hours.

### Learn (10 min)
- Every phase ends with a rebuild from git; the Istio gate requires that everything is "from manifests in git". Start practising that now, while the configuration is small.
- Order matters: Gateway API CRDs, then Istio (base, istiod, cni, ztunnel), then the app, then labels and waypoints.
- **How to learn this:**
  - **Anchor:** If you cannot rebuild it from the repo, you do not own it yet: git holds the values, scripts and manifests, the cluster holds only state.
  - **Inspect or break:** After the rebuild, compare `istioctl ztunnel-config workloads` and `kubectl get gateway -A` with what you had before deleting.
  - **Recall:** Write the rebuild order (MetalLB, base, istiod, cni, ztunnel, app, waypoint) from memory, then check it against your script.
  - **Log and link:** Log every manual step you needed in `notes/mistakes.md` and fix the script. Week 17 secures this mesh.

### Do
1. Remove everything: Bookinfo (`kubectl delete -k apps/bookinfo/base`), the Istio releases (`clusters/lab-kubeadm/istio/uninstall.sh`), and the namespaces `istio-system` and `outside`.
2. Rebuild from the repo only, with a timer: CRDs, `install.sh`, `kubectl apply -k apps/bookinfo/base`, then check the gateway, ambient enrolment and waypoint.
3. Add an overlay `apps/bookinfo/overlays/lab-kubeadm` for anything cluster-specific, and point your instructions at it.
4. Write a short "Rebuild Istio" section in `README.md` with the commands in order.
5. Write `notes/week-16.md` (components, what surprised you, the rebuild time), commit, push, open a pull request with what you learned, and merge it:
   ```bash
   git add . && git commit -m "feat: istio and bookinfo rebuildable from git" && git push -u origin phase-05/week-16-istio-install
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

**Break/fix.** After the rebuild, delete only the namespace label by hand and see whether your repo notices.

:::details Break/fix answer (try it first)
The repo applies the namespace manifest, so re-applying restores the label. If your manifests do not contain the namespace label, the rebuild will leave Bookinfo outside the mesh: that gap is the lesson. Add the label to the namespace manifest in git.
:::

### Check yourself
- In what order do the pieces have to go back, and why?
- What, if anything, did you have to do by hand that isn't in the repo?
- Which objects would you need to back up if Istio's own state mattered? (Hint: is there any?)

Docs: ambhelm book gwapi
