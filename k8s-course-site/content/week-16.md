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
This week starts phase 5, and it is the most jargon-heavy week in the course so far. Words like *mesh*, *sidecar*, *ztunnel*, *waypoint*, *HBONE* and *mTLS* will arrive fast. Don't worry: Day 1 builds the picture slowly, with no commands until you know what each piece does to a request, and every later day adds one piece at a time.

What you need from earlier weeks: a working `lab-kubeadm` cluster (week 8), Services and the Gateway API (week 5: Gateway, HTTPRoute and their `status.conditions`), Helm (week 2), and the habit of committing every day.

:::note
**Versions on this page.** Istio 1.32 is current as this is written (1.32.1; 1.31 and 1.30 are also still supported). Use the newest 1.32 patch from the Istio site wherever this page says `ISTIO_VERSION`. Istio moves fast: a command or output format may look slightly different in your release. Where this page is unsure, it says so.
:::

### What you'll have by Sunday
- MetalLB giving LoadBalancer addresses from 192.168.122.200 to .220 on the libvirt network.
- Istio ambient (istiod, istio-cni, ztunnel) installed from Helm values in `clusters/lab-kubeadm/istio/`.
- Bookinfo in namespace `default`, reachable through a Gateway API ingress, enrolled in ambient, with a waypoint.

### This week's git habit
- Work on the branch `phase-05/week-16-istio-install`, created on Day 1.
- Every day ends with a commit, for example `feat: istio ambient from helm values`.
- Cluster-wide pieces (MetalLB, Istio values) go in `clusters/lab-kubeadm/`; the app goes in `apps/bookinfo/`.
- Day 6 ends with a push, a pull request and a merge.

## Day 1: Mesh concepts and cluster prep
Goal: Know what each Istio component does before you install it, and give lab-kubeadm LoadBalancer addresses and the istioctl CLI.

:::note
**Outside reading needed today: two quick lookups, about 10 minutes.**
1. **The current MetalLB release number** (step 3). Search for "MetalLB releases" and open its GitHub releases page; copy the newest `v0.x.y` tag. You only need the number.
2. **Istio's "Platform-Specific Prerequisites" page** (step 5). Find it from the Istio docs (Install, then Platform Setup or Prerequisites). Read only the parts about kernel modules, iptables or nftables, and Red Hat-family systems. It tells you what Rocky Linux may need loaded before ztunnel and istio-cni work. If you see nothing that applies, carry on.

Everything else, including all of the concepts, is on this page.
:::

### Learn (35 min)

#### The problem: lots of small services all talking to each other
Picture the app you'll use all phase, **Bookinfo**. It is four small programs (services) that call each other over the network:

```text Bookinfo
browser ──▶ productpage ──▶ details
                   │
                   └──────▶ reviews ──▶ ratings
```

Every one of those arrows is an HTTP call between pods. Now ask some awkward questions about each arrow:
- **Is it encrypted?** Plain Kubernetes pod-to-pod traffic is not. Anyone who can see the network can read it.
- **Who is calling?** `ratings` gets a connection from an IP address. Pod IPs change every restart, so an IP says almost nothing about *who* is on the other end.
- **What if it fails?** Should the caller retry? How long should it wait?
- **Can I send 10% of users to a new version?** A Service spreads traffic evenly over its pods; it can't do "10% to v3".
- **What is happening?** Which calls are slow? Which ones fail?

You *could* write code for all of that in every service, in every language, and keep it all in step. Nobody wants to. A **service mesh** is the idea of taking those jobs out of the apps and giving them to the infrastructure, so every service gets them the same way, with no code changes.

#### The office post room
Think of an office building where staff send each other internal letters.
- Without a mesh, every employee walks their own letters to the recipient's desk. No envelopes are sealed, no one checks ID, and if the recipient is out, the letter is just lost.
- With a mesh, letters go through **post rooms**. The post room seals each letter in a tamper-proof envelope, checks the sender's staff badge, checks the recipient's badge at the other end, keeps a log, and follows house rules ("only Finance may send letters to Payroll").

Employees (your apps) keep writing ordinary letters (plain HTTP). The post rooms do the rest. Where the analogy breaks: real post rooms are slow. A mesh adds well under a millisecond per hop for the basic layer; the full HTTP layer costs a bit more.

#### Two layers: the envelope and the letter
Networking people talk about **layers**. You need only two of them this phase:
- **L4 (layer 4)** is the *envelope*: which address and port it comes from, which it goes to, and (in a mesh) the sender's verified identity. You can make decisions without opening it: "Finance may send to Payroll."
- **L7 (layer 7)** is the *letter inside*: for HTTP, the method (`GET`, `POST`, `DELETE`), the path (`/ratings/1`), the headers. Decisions like "only `GET`" or "send requests with header `end-user: jason` to v2" need someone to open the envelope and read it.

Reading the letter costs more work than checking the envelope. Istio's newer design, **ambient mode**, is built around that fact.

#### The pieces of Istio, and what each one does
```text Ambient mode on lab-kubeadm
                    ┌────────────── istiod (control plane) ──────────────┐
                    │ watches Kubernetes, issues certificates, sends     │
                    │ configuration to every ztunnel and waypoint        │
                    └────────────────────────────────────────────────────┘
 worker1                                     worker2
 ┌───────────────────────────┐               ┌───────────────────────────┐
 │ productpage pod           │               │ reviews pod               │
 │      │ (plain HTTP)       │               │      ▲ (plain HTTP)       │
 │      ▼                    │   encrypted   │      │                    │
 │ ztunnel (one per node) ═══╪══ tunnel ════▶│ ztunnel (one per node)    │
 │ istio-cni (one per node)  │  port 15008   │ istio-cni (one per node)  │
 └───────────────────────────┘               └───────────────────────────┘
          optional: a waypoint proxy (L7) sits in the middle when you add one
```

- **istiod** is the *brain*. It is one Deployment in namespace `istio-system`. It watches Kubernetes (pods, Services) and Istio's own objects (policies, routes), turns them into configuration, and pushes that to the proxies. It is also a **certificate authority (CA)**: it hands every workload a short-lived certificate, its staff badge. If istiod goes down, traffic keeps flowing on the configuration and certificates already handed out; you just can't change anything until it's back.
- **ztunnel** ("zero-trust tunnel") is the *post room on each floor*. It is a DaemonSet: one pod per node. For every pod on its node that is in the mesh, it catches the pod's outgoing and incoming connections, wraps them in **mutual TLS** and carries them through a tunnel to the ztunnel on the destination's node. It works at L4 only: it checks badges and envelopes, and it never reads HTTP.
- **istio-cni** is the *plumber*. Also a DaemonSet. When a pod joins the mesh, it reaches into that pod's network setup and adds redirect rules so that the pod's traffic goes to ztunnel. That's why a pod can join the mesh **without a restart** and without any extra container.
- A **waypoint** is the *specialist desk that opens letters*. It is an ordinary Envoy proxy Deployment that you add only where you need L7 features: HTTP routing, retries, fault injection, rules on methods and paths. You'll add one on Day 5.

**Envoy** is a popular open-source proxy (a program that receives requests and forwards them). Istio uses it for waypoints and ingress gateways. ztunnel is a separate, smaller proxy written just for L4.

#### mTLS and HBONE, in one paragraph each
**TLS** is the encryption you know from `https://`: the server shows a certificate proving who it is. **Mutual TLS (mTLS)** means *both* sides show a certificate, so each knows exactly who the other is. In Istio a workload's certificate says which namespace and ServiceAccount it runs as, written as a **SPIFFE ID** such as `spiffe://cluster.local/ns/default/sa/bookinfo-reviews`. That is its identity, and policies use it instead of IP addresses.

**HBONE** is the name of the tunnel ztunnels use between nodes: mTLS-encrypted HTTP/2 `CONNECT` tunnels on port **15008**. You'll see `HBONE` in command output for "this pod's traffic is meshed" and `TCP` for "not meshed".

#### Ambient versus sidecar
Istio's original design, **sidecar mode**, puts an Envoy proxy container inside *every* pod. Every pod pays for a full L7 proxy and must restart to get one. Ambient splits the job: cheap L4 in ztunnel for everyone, L7 in waypoints only where needed. You learn ambient first (weeks 16 to 18) and sidecars in week 19 for comparison.

#### MetalLB: the address problem on bare metal
On Day 2 you'll create a Gateway, and Istio will make a Service of `type: LoadBalancer` for it. In a cloud, the cloud gives that Service a public address. On your libvirt VMs nobody does, so the Service sits at `EXTERNAL-IP <pending>` forever. **MetalLB** fills the gap. You give it a pool of spare addresses (192.168.122.200 to .220). When a LoadBalancer Service appears, MetalLB picks one and one node starts answering **ARP** for it, which is the "who has this IP address?" question machines on a local network ask. Traffic to that address then lands on that node, and kube-proxy forwards it to the right pods.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Service mesh | Infrastructure that handles encryption, identity, routing and telemetry between services |
| Control plane / data plane | The brain that decides (istiod) / the proxies that carry the traffic (ztunnel, waypoints) |
| L4 / L7 | The envelope (addresses, ports, identity) / the letter (HTTP method, path, headers) |
| istiod | Istio's control plane and certificate authority |
| ztunnel | Per-node L4 proxy: mTLS and identity for meshed pods |
| istio-cni | Per-node agent that redirects a meshed pod's traffic to ztunnel |
| Waypoint | Optional Envoy proxy that adds L7 features |
| mTLS | TLS where both sides prove who they are |
| SPIFFE ID | A workload identity: `spiffe://<trust domain>/ns/<namespace>/sa/<serviceaccount>` |
| HBONE | ztunnel's encrypted tunnel protocol, on port 15008 |
| MetalLB | Gives LoadBalancer Services real addresses on a bare-metal network |
| ARP | How a machine on a LAN asks "who has this IP?" |

### Do
1. **Start the branch and check the cluster is healthy:**
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-05/week-16-istio-install
   kubectl config use-context lab-kubeadm
   kubectl get nodes
   infra/verify.sh
   mkdir -p clusters/lab-kubeadm/metallb clusters/lab-kubeadm/istio
   ```
   You should see all nodes `Ready`:
   ```text Expected output, roughly
   NAME      STATUS   ROLES           AGE   VERSION
   cp1       Ready    control-plane   60d   v1.3x.y
   worker1   Ready    <none>          60d   v1.3x.y
   worker2   Ready    <none>          60d   v1.3x.y
   ```
   (`cp2` and `cp3` too if you kept them from week 9.) If a node is `NotReady`, fix that first: Istio on a sick cluster is miserable to debug. On the host, this shows whether a VM is even running:
   ```bash
   virsh list --all
   ```

2. **Break it first: a LoadBalancer with nobody to serve it.** Before installing MetalLB, see the problem it solves:
   ```bash
   kubectl create deploy lbtest --image=nginx:stable
   kubectl expose deploy lbtest --type=LoadBalancer --port=80
   kubectl get svc lbtest
   ```
   You should see:
   ```text Expected output, roughly
   NAME     TYPE           CLUSTER-IP     EXTERNAL-IP   PORT(S)        AGE
   lbtest   LoadBalancer   10.104.12.34   <pending>     80:31234/TCP   5s
   ```
   `<pending>` means "I asked for an outside address and nobody has given me one". Leave it there.

3. **Open MetalLB's port on the workers and install MetalLB.** MetalLB's speaker pods talk to each other on port 7946 (its "memberlist" protocol) to agree which node answers for each address. Put the release you looked up in `METALLB`:
   ```bash
   for h in worker1 worker2; do ssh lab@$h 'sudo firewall-cmd --permanent --add-port=7946/tcp --add-port=7946/udp && sudo firewall-cmd --reload'; done
   METALLB=v0.16.2     # REPLACE with the current release you looked up
   kubectl apply -f https://raw.githubusercontent.com/metallb/metallb/$METALLB/config/manifests/metallb-native.yaml
   kubectl -n metallb-system wait pod --all --for=condition=Ready --timeout=180s
   kubectl -n metallb-system get pods -o wide
   ```
   You should see `success` twice from firewalld, a list of `created` lines, then one `controller` pod and one `speaker` pod per node, all `Running`. If `kubectl apply` says `404 Not Found`, the version tag is wrong. If the wait times out, describe a pod and read its Events:
   ```bash
   kubectl -n metallb-system describe pod <name>
   ```

   Check `lbtest` again: still `<pending>`. MetalLB is running but has no addresses to hand out yet.

4. **Give MetalLB an address pool.** Two small objects: the pool itself, and an instruction to advertise it with ARP ("layer 2" mode).
   ```yaml clusters/lab-kubeadm/metallb/pool.yaml
   apiVersion: metallb.io/v1beta1
   kind: IPAddressPool              # "these addresses are yours to hand out"
   metadata:
     name: lab
     namespace: metallb-system      # MetalLB only reads its objects from its own namespace
   spec:
     addresses:
       - 192.168.122.200-192.168.122.220   # spare addresses on the libvirt default network
   ---
   apiVersion: metallb.io/v1beta1
   kind: L2Advertisement            # "answer ARP for addresses from these pools"
   metadata:
     name: lab
     namespace: metallb-system
   spec:
     ipAddressPools: [lab]
   ```
   Type it, then apply and test:
   ```bash
   kubectl apply -f clusters/lab-kubeadm/metallb/pool.yaml
   kubectl get svc lbtest
   curl -s -o /dev/null -w '%{http_code}\n' http://$(kubectl get svc lbtest -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
   kubectl delete deploy,svc lbtest
   ```
   You should see `EXTERNAL-IP 192.168.122.200` and then `200` from `curl` (run it on the Rocky host, which sits on the libvirt network). If you get `000` after a long pause, the address isn't being answered for: check the `L2Advertisement` exists and that the speakers are `Running`.

   A note on the range: libvirt's DHCP pool also covers .200 to .220. Your VMs use fixed reservations, so there's no clash in this lab. On a shared network you would shrink the DHCP range instead.

5. **Download Istio and put `istioctl` on your path.** `istioctl` is Istio's command-line tool: it installs Istio and, more usefully later, inspects and diagnoses it.
   ```bash
   cd ~ && curl -L https://istio.io/downloadIstio | ISTIO_VERSION=1.32.1 sh -     # use the current 1.32 patch
   sudo install ~/istio-1.32.*/bin/istioctl /usr/local/bin/
   istioctl version --remote=false
   istioctl x precheck
   ```
   The download creates a folder like `~/istio-1.32.1` holding `istioctl` and a `samples/` folder you'll use all phase. You should see:
   ```text Expected output, roughly
   client version: 1.32.1
   ✔ No issues found when checking the cluster. Istio is safe to install or upgrade!
   ```
   `precheck` checks your Kubernetes version and permissions. If it lists issues, read each one; most are warnings. Now do the platform-prerequisites lookup from the box at the top, and note anything that applies to Rocky in `notes/week-16.md`. If later on `istio-cni` or `ztunnel` pods log `iptables` or `nftables` errors, that page is where the fix usually is.

6. **Commit:**
   ```bash
   cd ~/k8s-lab && git add clusters notes && git commit -m "feat: metallb pool for lab-kubeadm"
   ```

### Check yourself
:::details Which Istio component issues workload certificates, and what identity do they carry?
istiod, acting as a certificate authority. Each certificate carries a SPIFFE ID made from the trust domain, the namespace and the ServiceAccount, for example `spiffe://cluster.local/ns/default/sa/bookinfo-reviews`.
:::

:::details In ambient mode, what does ztunnel do and what does a waypoint add?
ztunnel (one per node) catches meshed pods' traffic and carries it as mTLS through HBONE tunnels: encryption, identity and L4 rules. A waypoint (optional, per namespace or Service) opens the HTTP "letter" and adds L7 features: routing by header or weight, retries, fault injection, rules on methods and paths.
:::

:::details Why does a pod join the ambient mesh without a restart?
Nothing is added to the pod. istio-cni changes the redirect rules in the pod's network setup from the outside, so its traffic starts flowing through the node's ztunnel.
:::

:::details Why did `lbtest` stay at `<pending>` even after MetalLB was running?
MetalLB had no `IPAddressPool`, so it had no addresses to give out. Once the pool and `L2Advertisement` existed, the Service got .200 at once.
:::

:::details If istiod crashes, does traffic between meshed pods stop?
No. ztunnels and waypoints keep the configuration and certificates they already have. New configuration (and, eventually, certificate renewals) waits until istiod is back.
:::

Docs: what arch amb metallb plat

## Day 2: Install ambient with istioctl and deploy Bookinfo
Goal: A working ambient install, the Gateway API CRDs, and Bookinfo reachable through an ingress Gateway.

:::note
**Outside reading needed today: one quick lookup, about 5 minutes.** Step 1 needs the **Gateway API version that your Istio release expects**. Open the Istio docs page "Getting Started with Ambient" (or the Gateway API task) and copy the version from its `kubectl apply ... gateway-api/releases/download/vX.Y.Z/standard-install.yaml` command. Use that number, not the one printed here. Everything else is on this page.
:::

### Learn (25 min)

#### Installing with a profile
`istioctl install` takes a **profile**: a named preset of settings. The `ambient` profile installs exactly the three pieces from Day 1 into namespace `istio-system`:

```text What --set profile=ambient installs
istiod           Deployment   (1 pod)        the brain and CA
istio-cni-node   DaemonSet    (1 pod/node)   the plumber
ztunnel          DaemonSet    (1 pod/node)   the L4 post room
```

This prints every setting in the profile if you're curious. You won't need to change any today:

```bash
istioctl profile dump ambient
```

#### Why install the Gateway API separately?
You met the Gateway API in week 5: `Gateway` (a listener: "accept HTTP on port 80") and `HTTPRoute` (rules: "send `/productpage` to Service `productpage`"). Remember that these are **CRDs**, extra object types, not part of Kubernetes itself. Each cluster has to install them, and a controller has to act on them. On lab-k3s, Envoy Gateway was that controller. On lab-kubeadm, **Istio is the controller**. Istio also uses the Gateway API for its own waypoints, so ambient mode needs these CRDs.

The Gateway API ships in two **channels**: *standard* (stable features) and *experimental* (newer fields still being designed). You install standard. Some features you'll meet in week 18 only exist in experimental, and the page will say so then.

#### What happens when you create a Gateway
Istio provides two **GatewayClasses**, which you can think of as "kinds of proxy Istio knows how to build":
- `istio`: an ingress gateway, the front door from outside the cluster.
- `istio-waypoint`: a waypoint, for L7 inside the mesh (Day 5).

When you create a `Gateway` with `gatewayClassName: istio`, istiod notices and builds the proxy for you, which Istio calls *automated deployment*:

```text You create one object, Istio creates three
Gateway bookinfo-gateway  (you)
  ├─ Deployment     bookinfo-gateway-istio   an Envoy pod
  ├─ Service        bookinfo-gateway-istio   type LoadBalancer → MetalLB gives it .20x
  └─ ServiceAccount bookinfo-gateway-istio   its identity in the mesh
```

The name pattern is `<gateway name>-<class name>`. Remember the ServiceAccount: in week 17 you'll write rules that say "only the gateway may call productpage", and this is how you name it.

#### Bookinfo, the practice app
Bookinfo is Istio's sample app, shipped in your download under `samples/bookinfo/`. It's four services: `productpage` (the web page, Python) calls `details` (Ruby) and `reviews` (Java). `reviews` exists in three versions, which is why it's so useful for routing labs:

| Version | Calls `ratings`? | What the page shows |
|---|---|---|
| `reviews-v1` | no | reviews, no stars |
| `reviews-v2` | yes | black stars |
| `reviews-v3` | yes | red stars |

`bookinfo.yaml` creates one `reviews` Service over all three versions, so plain Kubernetes spreads requests across them at random. `bookinfo-versions.yaml` adds one Service per version (`reviews-v1`, `reviews-v2`, ...), which week 18 uses for routing.

#### The ingress route, annotated
The sample `bookinfo-gateway.yaml` holds a Gateway and an HTTPRoute. This is roughly what's in it:

```yaml samples/bookinfo/gateway-api/bookinfo-gateway.yaml, annotated (roughly)
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: bookinfo-gateway
spec:
  gatewayClassName: istio          # "Istio, build me an ingress proxy"
  listeners:
    - name: http
      port: 80
      protocol: HTTP
      allowedRoutes:
        namespaces:
          from: Same               # only routes from this namespace may attach
---
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: bookinfo
spec:
  parentRefs:
    - name: bookinfo-gateway       # attach these rules to that Gateway
  rules:
    - matches:                     # any of these paths...
        - path: {type: Exact, value: /productpage}
        - path: {type: PathPrefix, value: /static}
        - path: {type: Exact, value: /login}
        - path: {type: Exact, value: /logout}
        - path: {type: PathPrefix, value: /api/v1/products}
      backendRefs:
        - name: productpage        # ...go to this Service
          port: 9080
```

Read your own copy and compare; release details may differ slightly:

```bash
less ~/istio-1.32.*/samples/bookinfo/gateway-api/bookinfo-gateway.yaml
```

#### Words you just met
| Word | Plain meaning |
|---|---|
| Profile | A named preset of install settings (`ambient`, `default`, `demo`, ...) |
| GatewayClass | A kind of proxy a controller can build; Istio offers `istio` and `istio-waypoint` |
| Automated deployment | Istio creating the Deployment, Service and ServiceAccount for a Gateway |
| Standard / experimental channel | Stable Gateway API fields / newer fields still being designed |
| `istioctl analyze` | Checks your Istio and Gateway API objects for mistakes |

### Do
1. **Install the Gateway API CRDs (if missing), then ambient:**
   ```bash
   GW=v1.7.0       # REPLACE with the version the Istio docs for your release name
   kubectl get crd gateways.gateway.networking.k8s.io &>/dev/null || \
     kubectl apply --server-side -f https://github.com/kubernetes-sigs/gateway-api/releases/download/$GW/standard-install.yaml
   kubectl get crd | grep gateway.networking.k8s.io
   istioctl install --set profile=ambient --skip-confirmation
   ```
   The first line only installs the CRDs if they're not already there. `--server-side` lets the API server do the merge, which large CRDs need. You should see a handful of CRDs (`gatewayclasses`, `gateways`, `httproutes`, `grpcroutes`, `referencegrants`, maybe more), then Istio's progress ticks:
   ```text Expected output, roughly
   ✔ Istio core installed ⛵️
   ✔ Istiod installed 🧠
   ✔ CNI installed 🪢
   ✔ Ztunnel installed 🔒️
   ✔ Installation complete
   ```
   If it hangs on one component, open a second terminal and list the pods, then `describe` the one that isn't `Running`:
   ```bash
   kubectl -n istio-system get pods
   ```

2. **Look at what was installed and where:**
   ```bash
   kubectl -n istio-system get pods -o wide
   kubectl -n istio-system get ds
   kubectl get gatewayclass
   kubectl -n istio-system logs ds/ztunnel | head -20
   ```
   You should see one `istiod` pod, and one `istio-cni-node-…` and one `ztunnel-…` pod **per node** (the NODE column shows each node once for each DaemonSet). `get gatewayclass` lists `istio` and `istio-waypoint` (maybe also `istio-remote`) with `ACCEPTED True`. The ztunnel log shows start-up lines, something like `info ... listener established address=...:15008`. You don't have to understand every log line; you're getting used to where to look.

3. **Deploy Bookinfo and its ingress:**
   ```bash
   cd ~/istio-1.32.*
   kubectl apply -f samples/bookinfo/platform/kube/bookinfo.yaml
   kubectl apply -f samples/bookinfo/platform/kube/bookinfo-versions.yaml
   kubectl wait pod --all --for=condition=Ready --timeout=300s
   kubectl get pods
   kubectl apply -f samples/bookinfo/gateway-api/bookinfo-gateway.yaml
   kubectl get gateway bookinfo-gateway
   kubectl get deploy,svc,sa | grep bookinfo-gateway
   ```
   The wait can take a few minutes the first time while images download. You should see six Bookinfo pods (`details-v1`, `productpage-v1`, `ratings-v1`, `reviews-v1`, `-v2`, `-v3`), each `1/1`. Note the `1/1`: there's only one container per pod, because ambient adds nothing to your pods. Then:
   ```text Expected output, roughly
   NAME               CLASS   ADDRESS           PROGRAMMED   AGE
   bookinfo-gateway   istio   192.168.122.200   True         20s
   ```
   `PROGRAMMED True` means Istio built the proxy and it has an address. If ADDRESS is empty and PROGRAMMED is `False` for more than a minute, check the Service:
   ```bash
   kubectl get svc bookinfo-gateway-istio
   ```
   An EXTERNAL-IP of `<pending>` means MetalLB isn't handing out addresses (back to Day 1 step 4).

4. **Send your first request through the front door:**
   ```bash
   GWIP=$(kubectl get svc bookinfo-gateway-istio -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
   echo $GWIP
   curl -s http://$GWIP/productpage | grep -o '<title>.*</title>'
   ```
   You should see `<title>Simple Bookstore App</title>`. Open `http://192.168.122.200/productpage` (your `$GWIP`) in a browser on the host too: a book page with details and reviews.

5. **Watch the three reviews versions.** Without any routing rules, the `reviews` Service picks a version at random:
   ```bash
   for i in $(seq 10); do curl -s http://$GWIP/productpage | grep -c 'glyphicon-star' ; done
   ```
   You should see a mix of `0` (reviews-v1: no stars) and a positive count (v2 or v3: stars). Refresh the browser a few times and you'll see no stars, black stars and red stars. Week 18 takes control of this.

6. **Break it: point the route at a Service that doesn't exist.**
   ```bash
   kubectl edit httproute bookinfo
   ```
   In the editor, change `name: productpage` under `backendRefs` to `name: productpage-typo`, save and quit. Then:
   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' http://$GWIP/productpage
   kubectl get httproute bookinfo -o jsonpath='{range .status.parents[*].conditions[*]}{.type}={.status} {.reason}{"\n"}{end}'
   istioctl analyze
   ```
   You should see `500`, and conditions like:
   ```text Expected output, roughly
   Accepted=True Accepted
   ResolvedRefs=False BackendNotFound
   ```
   How to read it: `Accepted=True` means the route attached to the Gateway fine. `ResolvedRefs=False` means one of the things it points at can't be found. The Gateway API rule is that requests for a broken backend get a 500 rather than going somewhere else. `istioctl analyze` may also print a warning about the missing reference; if it says `✔ No validation issues found`, the route status is the place to look. Put `productpage` back and check you get `200`:
   ```bash
   kubectl edit httproute bookinfo
   curl -s -o /dev/null -w '%{http_code}\n' http://$GWIP/productpage
   ```

7. **Keep Bookinfo in your repo.** From now on the app is yours:
   ```bash
   mkdir -p ~/k8s-lab/apps/bookinfo/base
   cp ~/istio-1.32.*/samples/bookinfo/platform/kube/bookinfo.yaml \
      ~/istio-1.32.*/samples/bookinfo/platform/kube/bookinfo-versions.yaml \
      ~/istio-1.32.*/samples/bookinfo/gateway-api/bookinfo-gateway.yaml ~/k8s-lab/apps/bookinfo/base/
   cd ~/k8s-lab/apps/bookinfo/base
   cat > kustomization.yaml <<'EOF'
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   namespace: default
   resources:
     - bookinfo.yaml
     - bookinfo-versions.yaml
     - bookinfo-gateway.yaml
   EOF
   kubectl kustomize . | grep -c '^kind:'
   cd ~/k8s-lab && git add apps && git commit -m "feat: bookinfo app and gateway"
   ```
   `kubectl kustomize` prints the combined YAML without applying it; the count should be around 20 objects. If it errors, check the file names in `resources:`.

### Check yourself
:::details Which object did you create to get an ingress proxy, and what did Istio create in response?
A Gateway with `gatewayClassName: istio`. Istio created a Deployment, a LoadBalancer Service and a ServiceAccount, all named `bookinfo-gateway-istio`.
:::

:::details Why install the Gateway API CRDs separately from Istio?
They are not part of Kubernetes itself. They are CRDs maintained by the Kubernetes Gateway API project, shared by many controllers, so you install the version your Istio release expects.
:::

:::details Which Bookinfo services call `ratings`?
Only `reviews-v2` and `reviews-v3`. `reviews-v1` never calls `ratings`, which is why it shows no stars.
:::

:::details The route said `ResolvedRefs=False`. What does that mean, and what did clients get?
The route attached to its Gateway, but a `backendRef` points at something that can't be found. Clients got HTTP 500 for the requests that rule matched.
:::

Docs: ambgs book igw gwapi

## Day 3: Enrol Bookinfo in the mesh
Goal: Add Bookinfo to the ambient mesh with one label, and prove its traffic is now mutual TLS through ztunnel.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### Installing Istio meshed nothing yet
Yesterday you installed Istio and Bookinfo works, but none of Bookinfo's traffic goes through ztunnel. Ambient mode is **opt-in**: a pod is only in the mesh if you say so. You opt in a whole namespace with one label:

```bash
kubectl label namespace default istio.io/dataplane-mode=ambient
```

#### What happens when you add the label
```text Enrolment, step by step
1. You label the namespace.
2. istio-cni (on every node) sees the label and, for each pod in that
   namespace on its node, adds redirect rules inside the pod's network
   setup: "send traffic to the local ztunnel instead".
3. istio-cni tells the local ztunnel "this pod is yours now".
4. ztunnel asks istiod for a certificate for that pod's ServiceAccount,
   and starts handling its connections.
```

Nothing restarts. The pods don't even know. New pods created later in the namespace get the same treatment as they start.

#### One request, followed all the way
Here's what happens to `curl http://productpage:9080/productpage` from a `curl` pod, once both pods are enrolled:

```text curl pod → productpage, in ambient mode
curl pod (node A)
  │  plain HTTP, as always; the app knows nothing
  ▼
ztunnel on node A
  │  "the sender is spiffe://cluster.local/ns/default/sa/curl"
  │  opens mTLS using curl's certificate, checks productpage's certificate
  ▼  HBONE tunnel, encrypted, to productpage's pod IP on port 15008
ztunnel on node B (or the same node)
  │  checks curl's certificate, applies any L4 rules
  ▼  plain HTTP again, into the pod
productpage pod
```

The apps send and receive ordinary HTTP. The bit across the network is encrypted, and both ztunnels know *exactly* which ServiceAccount is on each end.

#### Identity: where the SPIFFE ID comes from
Each pod runs as a **ServiceAccount** (week 11's RBAC identity for pods). Bookinfo's manifests give each service its own: `bookinfo-productpage`, `bookinfo-reviews` and so on. Istio builds the identity from that:

```text
spiffe://cluster.local/ns/default/sa/bookinfo-productpage
         └─ trust domain └─ namespace └─ ServiceAccount
```

The **trust domain** is a name for "everything this mesh's CA vouches for"; `cluster.local` is the default. Because identity comes from the ServiceAccount, not the IP, a pod keeps its identity wherever it is scheduled and however often it restarts.

#### What about pods outside the mesh?
A pod in a namespace *without* the label still sends plain traffic. When that traffic arrives at an enrolled pod, ztunnel on the receiving side by default lets it in (this default is called **PERMISSIVE**). So after today: inside the mesh is encrypted; from outside the mesh still works in plain text. Locking that door is week 17, Day 1.

#### Reading the two key commands
`istioctl ztunnel-config workloads` lists every pod the ztunnels know about. The **PROTOCOL** column is the one that matters today:
- `HBONE`: this pod is captured; its traffic goes through ztunnel with mTLS.
- `TCP`: not captured; plain Kubernetes networking.

`istioctl ztunnel-config certificates` lists the certificates ztunnels hold for the pods on their nodes: a `Leaf` certificate per identity and the `Root` it was signed with, with validity times. Certificates last about a day by default and are renewed automatically.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Enrol | Put a pod into the ambient mesh (label `istio.io/dataplane-mode=ambient`) |
| Captured | A pod whose traffic istio-cni redirects to ztunnel |
| Trust domain | The name of the identity space your mesh CA vouches for (`cluster.local`) |
| PERMISSIVE | The default: enrolled pods also accept plain traffic from outside the mesh |
| Leaf / root certificate | A workload's own certificate / the CA certificate that signed it |

### Do
1. **Deploy two test clients**, one that will be outside the mesh and one inside. Istio's `samples/curl/curl.yaml` is a tiny pod with `curl` in it, running as ServiceAccount `curl`:
   ```bash
   cd ~/istio-1.32.*
   kubectl create ns outside
   kubectl -n outside apply -f samples/curl/curl.yaml
   kubectl apply -f samples/curl/curl.yaml       # in default, which you're about to enrol
   kubectl wait pod -l app=curl --for=condition=Ready -A --timeout=120s
   ```
   You should see `serviceaccount/curl created`, `service/curl created` and `deployment.apps/curl created` twice, then two `condition met` lines.

2. **Before enrolling, look at what ztunnel sees:**
   ```bash
   istioctl ztunnel-config workloads | head -20
   ```
   You should see something like:
   ```text Expected output, roughly
   NAMESPACE  POD NAME                         ADDRESS      NODE     WAYPOINT PROTOCOL
   default    curl-6c88b89ddf-6kq2w            10.244.1.17  worker1  None     TCP
   default    details-v1-7d8b7c96d5-8mqvh      10.244.2.9   worker2  None     TCP
   default    productpage-v1-6b7f6db4f4-hlz2c  10.244.1.12  worker1  None     TCP
   ...
   ```
   ztunnel knows about every pod in the cluster (it needs to, to route), but every row says `TCP`: nobody is captured yet. Note the pod AGEs with `kubectl get pods` too.

3. **Enrol the namespace, then look again:**
   ```bash
   kubectl label namespace default istio.io/dataplane-mode=ambient
   kubectl get pods
   istioctl ztunnel-config workloads | grep -E 'NAMESPACE|default'
   istioctl ztunnel-config certificates | head
   ```
   You should see:
   - `kubectl get pods`: the **same AGE** as before and `RESTARTS 0`. Nothing was restarted.
   - The workloads in `default` now say `HBONE`. (The gateway pod `bookinfo-gateway-istio-…` may still say `TCP`, or look different: it is an Envoy proxy that speaks HBONE itself, so it doesn't need capturing.)
   - Certificates, something like:
   ```text Expected output, roughly
   CERTIFICATE NAME                                          TYPE  STATUS    VALID CERT  SERIAL NUMBER  NOT AFTER             NOT BEFORE
   spiffe://cluster.local/ns/default/sa/bookinfo-details     Leaf  Available true        3f9a...        2026-12-18T10:02:11Z  2026-12-17T10:00:11Z
   spiffe://cluster.local/ns/default/sa/bookinfo-details     Root  Available true        8c1e...        2036-12-15T09:40:02Z  2026-12-17T09:40:02Z
   ...
   ```
   Read it: one Leaf per ServiceAccount, valid for about 24 hours, signed by a Root that istiod created at install time.

   If the `default` rows still say `TCP` after a minute, check the label is there, and look at the istio-cni log for errors (iptables or nftables messages mean the Day 1 prerequisites page applies to you):
   ```bash
   kubectl get ns default --show-labels
   kubectl -n istio-system logs ds/istio-cni-node | tail
   ```

4. **Generate traffic and find it in ztunnel's logs:**
   ```bash
   kubectl exec deploy/curl -- curl -s http://productpage:9080/productpage | grep -o '<title>.*</title>'
   kubectl -n istio-system logs ds/ztunnel --all-containers --since=1m --prefix | grep productpage | tail -3
   ```
   `ds/ztunnel` alone only reads *one* ztunnel pod; `--prefix` labels each line with the pod it came from, so you know which node logged it. If you get no lines, the request may have been handled by a ztunnel on another node: list the ztunnel pods, then read each one's log:
   ```bash
   kubectl -n istio-system get pods -l app=ztunnel
   kubectl -n istio-system logs <ztunnel-pod-name> --since=1m | grep productpage | tail -3
   ```
   You're looking for a line like this (wrapped here):
   ```text Expected output, roughly
   info access connection complete
     src.addr=10.244.1.17:48312 src.workload="curl-6c88b89ddf-6kq2w" src.namespace="default"
     src.identity="spiffe://cluster.local/ns/default/sa/curl"
     dst.addr=10.244.1.12:15008 dst.hbone_addr=10.244.1.12:9080
     dst.service="productpage.default.svc.cluster.local" dst.workload="productpage-v1-6b7f6db4f4-hlz2c"
     dst.identity="spiffe://cluster.local/ns/default/sa/bookinfo-productpage"
     direction="outbound" bytes_sent=82 bytes_recv=5293 duration="14ms"
   ```
   How to read it: `src.identity` and `dst.identity` are the two verified badges. `dst.addr=...:15008` is the HBONE tunnel port; `dst.hbone_addr=...:9080` is where the tunnel delivers inside the pod. This one log line is your proof of mTLS.

5. **Call from outside the mesh:**
   ```bash
   kubectl -n outside exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://productpage.default:9080/productpage
   ```
   You should see `200`. The `outside` pod isn't enrolled, so it sent plain HTTP, and the receiving ztunnel accepted it because the default is PERMISSIVE. Write in `notes/week-16.md`: "outside → productpage works, unencrypted. Fix in week 17."

6. **Break it: remove the label.**
   ```bash
   kubectl label namespace default istio.io/dataplane-mode-
   istioctl ztunnel-config workloads | grep -E 'NAMESPACE|default'
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://productpage:9080/productpage
   ```
   The trailing `-` on a label name removes it. You should see `TCP` again for every `default` pod, and still `200`. Traffic carries on, just without encryption or identity: ambient is a layer *on top of* Kubernetes networking, so taking it away doesn't break the app. That also means a forgotten label is silent. Nothing tells you a namespace has fallen out of the mesh, except this command. Put the label back:
   ```bash
   kubectl label namespace default istio.io/dataplane-mode=ambient
   ```

7. **Put the label in git.** If the label lives only in the cluster, a rebuild silently leaves Bookinfo unmeshed. Add a namespace manifest:
   ```yaml apps/bookinfo/base/namespace.yaml
   apiVersion: v1
   kind: Namespace
   metadata:
     name: default
     labels:
       istio.io/dataplane-mode: ambient   # enrol every pod in this namespace in ambient
   ```
   Add `- namespace.yaml` to the top of `resources:` in `apps/bookinfo/base/kustomization.yaml`, check the output starts with the Namespace, and commit:
   ```bash
   cd ~/k8s-lab
   kubectl kustomize apps/bookinfo/base | head -8
   git add apps notes && git commit -m "feat: enrol bookinfo in ambient"
   ```

### Check yourself
:::details Why didn't the pods restart when you labelled the namespace?
Nothing was added to the pods. istio-cni changed their traffic redirection from outside, and the node's ztunnel took over their connections.
:::

:::details What SPIFFE identity does `productpage` have, and where does each part come from?
`spiffe://cluster.local/ns/default/sa/bookinfo-productpage`: the trust domain `cluster.local`, the namespace `default`, and the ServiceAccount `bookinfo-productpage` set in its Deployment.
:::

:::details Is traffic from a non-mesh pod to an enrolled pod encrypted? Is it allowed?
Not encrypted: the sender isn't in the mesh, so it sends plain text. It's allowed by default (PERMISSIVE). Week 17 changes that with a STRICT PeerAuthentication.
:::

:::details Which command tells you whether a pod is in the mesh, and what do you look for?
`istioctl ztunnel-config workloads`: `HBONE` in the PROTOCOL column means captured; `TCP` means not.
:::

Docs: ambgs amb isec ambdata

## Day 4: Reinstall with Helm, from values in git
Goal: Remove the istioctl install and reinstall the same thing with Helm, from values files you commit.

:::note
**Outside reading needed today: none.** Everything you need is on this page. (The Helm chart repository URL in step 3 is Istio's published one; if `helm repo add` fails, the Istio "Install with Helm" page has the current URL.)
:::

### Learn (25 min)

#### Same result, different tool
`istioctl install` was quick, but the settings lived on your command line and are now gone. In phase 7 a GitOps tool will install everything from git, and GitOps tools speak Helm and plain manifests, not `istioctl`. So you'll reinstall the same ambient mesh with **Helm** (week 2), from small values files in your repo. Helm also makes the canary upgrade in week 21 easier, because each install is a named, versioned release.

#### The four charts, and why the order matters
Istio publishes one Helm chart per piece. Think of building a house: foundations, then the site office, then the plumbing, then the post room.

| Order | Release | Chart | What it installs | Why it goes here |
|---|---|---|---|---|
| 1 | `istio-base` | `istio/base` | Istio's CRDs and cluster-wide roles | Nothing else can be created until the object types exist |
| 2 | `istiod` | `istio/istiod` | The control plane and CA | ztunnel needs it for certificates and config |
| 3 | `istio-cni` | `istio/cni` | The per-node plumber | It tells ztunnel which pods to handle |
| 4 | `ztunnel` | `istio/ztunnel` | The per-node L4 proxy | Needs both istiod and istio-cni to do its job |

A fifth chart, `istio/gateway`, installs a hand-managed ingress gateway. You don't need it: the Gateway API builds gateways for you.

ztunnel and istio-cni work as a pair: the CNI agent on each node keeps a connection to that node's ztunnel and hands it each enrolled pod as it appears. Without the CNI agent, ztunnel has nothing to serve.

#### What goes in a values file
A values file holds only the settings that differ from the chart's defaults. For ambient, that's very little:

```yaml clusters/lab-kubeadm/istio/istiod-values.yaml, annotated
profile: ambient     # switch on the settings istiod needs for ambient mode
```

The `cni` chart needs `profile: ambient` too (it turns on ambient redirection), and `ztunnel` needs nothing. Short values files are a feature: anyone reading the repo sees exactly what you changed.

#### Taking the old install away
`istioctl uninstall --purge` removes everything `istioctl install` created, including Istio's CRDs. Your Bookinfo pods keep running, because ambient never put anything inside them. While ztunnel is gone, calls between Bookinfo pods may fail or travel unencrypted for a short while; that's expected, and the mesh picks the pods back up as soon as the new ztunnel is running, because the namespace label is still there. (On a real system you'd remove the namespace label first. Here you keep it, to watch re-capture happen.)

#### Words you just met
| Word | Plain meaning |
|---|---|
| Release | One installed copy of a Helm chart, with a name (`istiod`) |
| Values file | Your settings for a chart, overriding its defaults |
| `helm list` / `helm get values` | Show releases / show the values a release was installed with |

### Do
1. **Uninstall the istioctl install:**
   ```bash
   istioctl uninstall --purge -y
   kubectl -n istio-system get all
   kubectl get pods
   ```
   You should see a list of `removed` lines, then `No resources found in istio-system namespace.` (the namespace itself may remain). Bookinfo's pods are still `Running` with the same ages. Gateway objects remain too, but nothing serves them until istiod returns.

2. **Write the values files.** Type them; they're tiny:
   ```yaml clusters/lab-kubeadm/istio/istiod-values.yaml
   profile: ambient
   ```
   ```yaml clusters/lab-kubeadm/istio/cni-values.yaml
   profile: ambient
   ```
   ```yaml clusters/lab-kubeadm/istio/ztunnel-values.yaml
   {}
   ```
   `{}` is an empty YAML map: "no changes". Having the file still helps, because it shows you thought about ztunnel and have a place for future settings.

3. **Install the charts, in order, pinned to the same version as your istioctl:**
   ```bash
   cd ~/k8s-lab/clusters/lab-kubeadm/istio
   V=1.32.1      # your Istio version, same as istioctl
   helm repo add istio https://istio-release.storage.googleapis.com/charts && helm repo update
   helm install istio-base istio/base -n istio-system --create-namespace --version $V --wait
   helm install istiod istio/istiod -n istio-system --version $V -f istiod-values.yaml --wait
   helm install istio-cni istio/cni -n istio-system --version $V -f cni-values.yaml --wait
   helm install ztunnel istio/ztunnel -n istio-system --version $V -f ztunnel-values.yaml --wait
   helm list -n istio-system
   ```
   `--wait` makes Helm wait until the pods are ready before returning, so the next chart never starts before the one it depends on. Each install ends with `STATUS: deployed`. Then:
   ```text Expected output, roughly
   NAME        NAMESPACE     REVISION  STATUS    CHART           APP VERSION
   istio-base  istio-system  1         deployed  base-1.32.1     1.32.1
   istio-cni   istio-system  1         deployed  cni-1.32.1      1.32.1
   istiod      istio-system  1         deployed  istiod-1.32.1   1.32.1
   ztunnel     istio-system  1         deployed  ztunnel-1.32.1  1.32.1
   ```
   If an install times out, list the pods and `describe` the one that isn't ready:
   ```bash
   kubectl -n istio-system get pods
   ```

4. **Check Bookinfo came back into the mesh on its own:**
   ```bash
   istioctl ztunnel-config workloads | grep -E 'NAMESPACE|default'
   kubectl get gateway bookinfo-gateway
   curl -s -o /dev/null -w '%{http_code}\n' http://$GWIP/productpage
   helm get values istiod -n istio-system
   ```
   You should see `HBONE` for the `default` pods, the gateway `PROGRAMMED True`, and `200` (set `GWIP` again as on Day 2 if this is a new terminal). `helm get values` prints `profile: ambient`, the values you supplied. If the gateway request fails, give istiod a minute to rebuild the gateway proxy.

5. **Script it.** Two short scripts mean a rebuild is one command, and the version lives in one place:
   ```bash clusters/lab-kubeadm/istio/install.sh
   #!/bin/bash
   set -euo pipefail                  # stop at the first error
   V=1.32.1                           # the only place the Istio version is written
   cd "$(dirname "$0")"               # run from this folder, wherever you call it from
   helm repo add istio https://istio-release.storage.googleapis.com/charts 2>/dev/null || true
   helm repo update istio
   helm upgrade --install istio-base istio/base -n istio-system --create-namespace --version $V --wait
   helm upgrade --install istiod istio/istiod -n istio-system --version $V -f istiod-values.yaml --wait
   helm upgrade --install istio-cni istio/cni -n istio-system --version $V -f cni-values.yaml --wait
   helm upgrade --install ztunnel istio/ztunnel -n istio-system --version $V -f ztunnel-values.yaml --wait
   ```
   ```bash clusters/lab-kubeadm/istio/uninstall.sh
   #!/bin/bash
   # reverse order: the last thing installed is the first removed
   helm uninstall ztunnel -n istio-system
   helm uninstall istio-cni -n istio-system
   helm uninstall istiod -n istio-system
   helm uninstall istio-base -n istio-system
   ```
   `helm upgrade --install` installs if missing and upgrades if present, so running `install.sh` twice is safe. Make both executable and run `install.sh` once:
   ```bash
   cd ~/k8s-lab/clusters/lab-kubeadm/istio
   chmod +x *.sh
   ./install.sh
   ```
   Every release should report `has been upgraded` with no errors.

6. **Break it: install ztunnel before istio-cni.** Remove just those two, then install them in the wrong order, *without* `--wait` so you can watch (set `V=1.32.1` again first if this is a new terminal):
   ```bash
   helm uninstall ztunnel -n istio-system && helm uninstall istio-cni -n istio-system
   helm install ztunnel istio/ztunnel -n istio-system --version $V -f ztunnel-values.yaml
   kubectl -n istio-system get pods -l app=ztunnel
   kubectl -n istio-system logs ds/ztunnel --tail=10
   istioctl ztunnel-config workloads | grep -E 'NAMESPACE|default'
   ```
   What to expect: the ztunnel pods start, but you'll likely see them stay `0/1` ready (or keep logging that they're waiting for, or can't connect to, the CNI agent), and the `default` pods are not served properly. The exact words differ between releases; what matters is that ztunnel can't do its job alone. Now finish the install in order:
   ```bash
   helm install istio-cni istio/cni -n istio-system --version $V -f cni-values.yaml --wait
   kubectl -n istio-system get pods
   ```
   Within a minute or so ztunnel should become `1/1` and the workloads show `HBONE` again. Write in `notes/week-16.md`, in your own words, why the order is base, istiod, cni, ztunnel.

7. **Commit:**
   ```bash
   cd ~/k8s-lab && git add . && git commit -m "feat: istio ambient from helm values"
   ```

### Check yourself
:::details Which chart installs the Istio CRDs?
`istio/base`, installed first as release `istio-base`.
:::

:::details Why did Bookinfo keep serving during the uninstall?
Ambient puts nothing inside your pods. The pods kept running; at worst their traffic briefly lost the mesh, and they were re-captured as soon as the new ztunnel was running because the namespace label was still there.
:::

:::details What does `--wait` buy you in `install.sh`?
Each chart waits until its pods are ready, so the next chart never starts before the piece it depends on.
:::

:::details What's the advantage of Helm over istioctl once GitOps arrives?
The install is a set of versioned charts plus small values files in git. GitOps tools can apply Helm charts directly, show diffs and roll back; they can't run `istioctl install`.
:::

Docs: ambhelm helm

## Day 5: Your first waypoint
Goal: Add a waypoint proxy for the Bookinfo namespace and see L7 behaviour appear.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (30 min)

#### What ztunnel can't do
ztunnel checks envelopes. It knows "a connection from `curl` to `reviews` on port 9080", but it never opens the envelope, so it can't see that the request is `GET /reviews/1` with a header `end-user: jason`. That keeps ztunnel small and fast. It also means anything that depends on HTTP needs another component:
- routing by header, path or weight ("10% to v3"),
- retries, timeouts, fault injection,
- rules like "only `GET`" or "only `/productpage`".

That component is a **waypoint**: an Envoy proxy that opens the envelope, reads the HTTP request, applies your L7 rules, then passes it on.

#### Where the waypoint sits in a request
```text curl → reviews, with a waypoint for the default namespace
curl pod ─▶ ztunnel (node A) ══HBONE══▶ waypoint pod ══HBONE══▶ ztunnel (node B) ─▶ reviews pod
                                        reads HTTP,
                                        picks v1/v2/v3,
                                        applies L7 rules
```

Three things to notice:
1. **It's the destination's waypoint.** The waypoint belongs to the namespace (or Service) being *called*. The caller doesn't need one. Here, any call *to* a Service in `default` goes through `default`'s waypoint.
2. **It's an extra hop.** Waypoints use CPU and add a little latency, so you add them only where you need L7 features. A namespace that only needs encryption needs no waypoint.
3. **ztunnel still carries the traffic.** The waypoint is in the middle of two encrypted hops. (Week 17 shows why this matters: the destination's ztunnel now sees the *waypoint* as the caller.)

#### How a namespace gets a waypoint
`istioctl waypoint apply -n default --enroll-namespace` does two things:
1. It creates a Gateway named `waypoint` with class `istio-waypoint`. As on Day 2, Istio then builds a Deployment, Service and ServiceAccount for it, here simply named `waypoint`.
2. It labels the namespace `istio.io/use-waypoint=waypoint`: "send traffic for Services in this namespace through the waypoint called `waypoint`".

You can also put `istio.io/use-waypoint` on one Service instead of the whole namespace. This is what the Gateway looks like:

```yaml apps/bookinfo/base/waypoint.yaml, annotated
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway                         # a waypoint is a Gateway API Gateway...
metadata:
  name: waypoint
  namespace: default
  labels:
    istio.io/waypoint-for: service    # handle traffic addressed to Services (the default)
spec:
  gatewayClassName: istio-waypoint    # ...of Istio's waypoint class
  listeners:
    - name: mesh
      port: 15008                     # it receives HBONE tunnels, like ztunnel does
      protocol: HBONE                 # an Istio-specific protocol value
```

#### An HTTPRoute for traffic inside the mesh
In week 5 every HTTPRoute had a Gateway as its `parentRefs`: "rules for traffic arriving at this front door". The Gateway API has a second use, called **GAMMA** (Gateway API for Mesh Management and Administration): make the parent a **Service**, and the route means "rules for traffic going *to* this Service from inside the mesh". In ambient, the waypoint is what applies those rules.

```yaml reviews-route.yaml, annotated
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: reviews
  namespace: default
spec:
  parentRefs:
    - group: ""             # "" is the core API group, where Service lives
      kind: Service         # parent is a Service, not a Gateway: mesh (GAMMA) routing
      name: reviews
      port: 9080
  rules:
    - matches:              # rule 1: requests carrying this header...
        - headers:
            - name: end-user
              value: jason
      backendRefs:
        - name: reviews-v2  # ...go to the v2 Service (from bookinfo-versions.yaml)
          port: 9080
    - backendRefs:          # rule 2: everything else
        - name: reviews-v1
          port: 9080
```

#### The silent no-op
If the namespace has no waypoint, nobody reads HTTP, so this route is simply not applied. Nothing errors and traffic keeps flowing, just not the way you asked. You'll cause this on purpose in step 5, because it's the most common ambient mistake.

#### Access logs
ztunnel logs every connection by default. Envoy proxies (waypoints, gateways) only log requests if you ask. Istio's **Telemetry** object switches on request logging mesh-wide with Istio's built-in `envoy` log provider:

```yaml clusters/lab-kubeadm/istio/telemetry-access-logs.yaml, annotated
apiVersion: telemetry.istio.io/v1
kind: Telemetry
metadata:
  name: mesh-default
  namespace: istio-system   # in the root namespace = applies to the whole mesh
spec:
  accessLogging:
    - providers:
        - name: envoy       # built-in provider: write access logs to the proxy's stdout
```

#### Words you just met
| Word | Plain meaning |
|---|---|
| Waypoint | An Envoy proxy that applies L7 rules for traffic to a namespace or Service |
| `istio.io/use-waypoint` | Label saying which waypoint handles traffic to this namespace or Service |
| GAMMA | Using Gateway API routes for traffic inside the mesh, with a Service as the parent |
| Access log | One line per HTTP request a proxy handled, with status code and timing |
| Telemetry | Istio object that configures logs, metrics and tracing |

### Do
1. **Turn on access logs** so you can see what the waypoint does. Type the Telemetry object above into `clusters/lab-kubeadm/istio/telemetry-access-logs.yaml` and apply it:
   ```bash
   cd ~/k8s-lab
   kubectl apply -f clusters/lab-kubeadm/istio/telemetry-access-logs.yaml
   ```
   You should see `telemetry.telemetry.istio.io/mesh-default created`.

2. **Create the waypoint and enrol the namespace in it:**
   ```bash
   istioctl waypoint apply -n default --enroll-namespace --wait
   kubectl get gateway waypoint
   kubectl get pods -l gateway.networking.k8s.io/gateway-name=waypoint
   kubectl get ns default --show-labels
   istioctl waypoint list -n default
   ```
   You should see a message that the waypoint was applied and the namespace labelled, then:
   ```text Expected output, roughly
   NAME       CLASS            ADDRESS        PROGRAMMED   AGE
   waypoint   istio-waypoint   10.101.44.17   True         15s

   NAME                        READY   STATUS    RESTARTS   AGE
   waypoint-6c7b9d8f5d-q2xkz   1/1     Running   0          15s
   ```
   The namespace labels now include `istio.io/dataplane-mode=ambient` and `istio.io/use-waypoint=waypoint`. The ADDRESS is a ClusterIP: a waypoint is only reachable inside the cluster. `istioctl ztunnel-config workloads` now shows `waypoint` in the WAYPOINT column for the `default` pods.

3. **Send requests and see them in the waypoint's access log:**
   ```bash
   for i in $(seq 5); do kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://productpage:9080/productpage; done
   kubectl logs deploy/waypoint --tail=5
   ```
   You should see five `200`s, and access-log lines something like:
   ```text Expected output, roughly
   [2026-12-17T10:31:02.113Z] "GET /productpage HTTP/1.1" 200 - via_upstream - "-" 0 5293 21 20 "-" "curl/8.x" "4f1c..." "productpage:9080" "envoy://connect_originate/10.244.1.12:9080" inbound-vip|9080|http|productpage.default.svc.cluster.local ...
   ```
   Read it left to right: time, the HTTP request (`GET /productpage`), status `200`, how it was answered (`via_upstream`: the real app replied), bytes, milliseconds, and which Service it was for. This is the waypoint *reading the letter*. ztunnel could never show you `/productpage`. If you see no lines, wait a few seconds and run the `kubectl logs` command again; if still nothing, check the Telemetry object was applied in `istio-system`:
   ```bash
   kubectl -n istio-system get telemetry
   ```

4. **Prove L7 works: route by header.** Type `reviews-route.yaml` from the annotated version above into `apps/bookinfo/base/reviews-route.yaml`, apply it, and test with and without the header:
   ```bash
   kubectl apply -f apps/bookinfo/base/reviews-route.yaml
   kubectl exec deploy/curl -- sh -c 'for i in $(seq 10); do curl -s http://reviews:9080/reviews/1; echo; done' | grep -o 'reviews-v[0-9]' | sort | uniq -c
   kubectl exec deploy/curl -- sh -c 'for i in $(seq 10); do curl -s -H "end-user: jason" http://reviews:9080/reviews/1; echo; done' | grep -o 'reviews-v[0-9]' | sort | uniq -c
   ```
   The `reviews` service's JSON reply includes the name of the pod that answered, so `grep -o` pulls out the version. You should see:
   ```text Expected output, roughly
        10 reviews-v1
        10 reviews-v2
   ```
   All plain requests went to v1, all `jason` requests to v2. Before the route, you'd have seen a random mix. If you still see a mix, check the route's status and that the namespace has its `use-waypoint` label:
   ```bash
   kubectl get httproute reviews -o yaml
   kubectl get ns default --show-labels
   ```

5. **Break it: take the namespace off the waypoint.**
   ```bash
   kubectl label ns default istio.io/use-waypoint-
   kubectl exec deploy/curl -- sh -c 'for i in $(seq 10); do curl -s -H "end-user: jason" http://reviews:9080/reviews/1; echo; done' | grep -o 'reviews-v[0-9]' | sort | uniq -c
   kubectl get httproute reviews
   istioctl analyze -n default
   ```
   You should see Jason's requests spread across v1, v2 and v3 again. The HTTPRoute still exists, and `kubectl get httproute` looks perfectly normal. Without a waypoint, nothing reads HTTP, so the route has no effect. `istioctl analyze` may or may not warn about this, depending on your release: **don't rely on it**. The reliable check is `istioctl waypoint list -n default` plus the WAYPOINT column in `istioctl ztunnel-config workloads`. Re-enrol:
   ```bash
   kubectl label ns default istio.io/use-waypoint=waypoint
   ```
   Run the Jason loop again: all v2. Log this "silent no-op" in `notes/mistakes.md`.

6. **Save the waypoint in git.** Type the annotated `waypoint.yaml` above into `apps/bookinfo/base/waypoint.yaml`. Add the use-waypoint label to `apps/bookinfo/base/namespace.yaml`, so its labels read:
   ```yaml
     labels:
       istio.io/dataplane-mode: ambient
       istio.io/use-waypoint: waypoint
   ```
   Add `waypoint.yaml` and `reviews-route.yaml` to `resources:` in the kustomization, then check and commit:
   ```bash
   cd ~/k8s-lab
   kubectl diff -k apps/bookinfo/base       # little or no difference = git matches the cluster
   git add apps clusters && git commit -m "feat: bookinfo waypoint, header route and access logs"
   ```
   `kubectl diff` shows what applying would change. A few lines of Istio-added labels or annotations are fine; a whole missing object means a file isn't in `resources:`.

### Check yourself
:::details Why does an HTTPRoute on a Service need a waypoint in ambient mode?
The route's rules are about HTTP (headers, paths, weights). ztunnel only handles L4 and never reads HTTP; the waypoint is the component that does, so it's the one that applies the route.
:::

:::details Whose waypoint does traffic pass through: the source's or the destination's?
The destination's. The waypoint belongs to the namespace or Service being called; the caller needs none.
:::

:::details What does `--enroll-namespace` do besides creating the Gateway?
It labels the namespace `istio.io/use-waypoint=waypoint`, so traffic to Services in it goes through that waypoint.
:::

:::details You removed the use-waypoint label and the route stopped working, but nothing reported an error. How would you notice this in real life?
By checking the data path, not the route object: `istioctl waypoint list`, the WAYPOINT column in `istioctl ztunnel-config workloads`, and the waypoint's access log (no new lines = no traffic through it). Better still, a test that measures the routing result, as you did with the `uniq -c` loop.
:::

Docs: wp igw gwhttp

## Day 6 (weekend): Rebuild the mesh from git
Goal: Wipe Istio and Bookinfo from lab-kubeadm and bring them back from the repo only, then merge the week. Allow about 2.5 hours.

:::note
**Outside reading needed today: none.** Everything you need is on this page and in your repo.
:::

### Learn (15 min)

#### Why rebuild now?
The phase 5 gate asks for everything "from manifests in git". The way to find out whether that's true is to delete it and rebuild using only what's in the repo. Every step you have to do from memory, or by copying from this website, is a gap in the repo. Practise now, while the setup is small: by week 21 it will have policies, routes and upgrades on top.

#### The rebuild order, and why
Things must come back in dependency order, like a house: you can't hang a door before the wall exists.

```text Rebuild order
1. MetalLB + pool          LoadBalancer addresses (gateways need them)
2. Gateway API CRDs        the Gateway/HTTPRoute object types
3. Istio: base → istiod → istio-cni → ztunnel     (install.sh)
4. Telemetry (access logs) needs Istio's CRDs from step 3
5. Bookinfo (apply -k)     namespace labels, app, gateway, waypoint, routes
```

If you apply step 4 before step 3, `kubectl` refuses the Telemetry object with `no matches for kind "Telemetry"` (Istio's CRDs don't exist yet); skip step 2 and the Gateway, the waypoint and the HTTPRoutes in step 5 fail the same way with `no matches for kind "Gateway"`. That error message always means "you skipped a step that installs a CRD".

#### An overlay for this cluster
Week 2 introduced Kustomize **overlays**: a base that's the same everywhere, plus a small folder per cluster with what's specific to it. Today you add `apps/bookinfo/overlays/lab-kubeadm/`. It may hold nothing but a reference to the base for now; later weeks add cluster-specific patches to it without touching the base.

#### Is there any Istio state to back up?
Think about it before the Check yourself question. istiod keeps its configuration in Kubernetes objects and rebuilds everything else (proxy configuration, workload certificates) from them. The one exception is the root CA's key, which istiod stores in a Secret called `istio-ca-secret` in `istio-system`. If you rebuild, a new root CA is created; that's harmless in a single lab cluster, but it matters in multicluster setups that must trust each other.

### Do
1. **Remove everything.** Note the time first.
   ```bash
   cd ~/k8s-lab
   kubectl delete -k apps/bookinfo/base
   kubectl delete -f ~/istio-1.32.*/samples/curl/curl.yaml     # the test client in default
   clusters/lab-kubeadm/istio/uninstall.sh
   kubectl delete ns istio-system outside
   ```
   You should see Bookinfo's objects `deleted`, plus one error you can ignore: `namespaces "default" is forbidden: this namespace may not be deleted`. Kubernetes never deletes `default`, so its labels stay. Remove them by hand so your rebuild has to put them back:
   ```bash
   kubectl label ns default istio.io/dataplane-mode- istio.io/use-waypoint-
   kubectl get pods -A | grep -E 'istio|bookinfo|productpage'    # should print nothing
   ```
   Keep MetalLB and the Gateway API CRDs; they're cluster plumbing. (For a harder test, remove MetalLB too.)

2. **Rebuild from the repo only, with a timer.** No scrolling back through this week's pages:
   ```bash
   date
   kubectl apply -f clusters/lab-kubeadm/metallb/pool.yaml
   clusters/lab-kubeadm/istio/install.sh
   kubectl apply -f clusters/lab-kubeadm/istio/telemetry-access-logs.yaml
   kubectl apply -k apps/bookinfo/base
   kubectl wait pod --all --for=condition=Ready --timeout=300s
   date
   ```
   Then check each layer:
   ```bash
   kubectl get ns default --show-labels
   istioctl ztunnel-config workloads | grep -E 'NAMESPACE|default'
   kubectl get gateway
   istioctl waypoint list -n default
   GWIP=$(kubectl get svc bookinfo-gateway-istio -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
   curl -s -o /dev/null -w '%{http_code}\n' http://$GWIP/productpage
   ```
   You should see both labels on `default`, `HBONE` for every Bookinfo pod, two Gateways (`bookinfo-gateway` and `waypoint`) `PROGRAMMED True`, and `200`. Run the Jason loop from Day 5 too: all v2. The `curl` test clients were never in git, so re-create them from `~/istio-1.32.*/samples/curl/curl.yaml` (in `default` and in a new `outside` namespace), or better, copy `curl.yaml` into `apps/bookinfo/base/` for `default`.

   If something is missing, that's the lesson: add it to the repo and rebuild again.

3. **Add an overlay for this cluster:**
   ```bash
   mkdir -p apps/bookinfo/overlays/lab-kubeadm
   cat > apps/bookinfo/overlays/lab-kubeadm/kustomization.yaml <<'EOF'
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   resources:
     - ../../base
   EOF
   kubectl diff -k apps/bookinfo/overlays/lab-kubeadm
   ```
   `kubectl diff` should show nothing or almost nothing: the overlay currently equals the base. From now on, apply the overlay.

4. **Write a "Rebuild Istio" section in `README.md`** with the commands in order, so that future you (or the week 21 gate) can rebuild without this website. Try it from memory first, then compare with the worked answer below.

5. **Write `notes/week-16.md`** (the components in your own words, what surprised you, your rebuild time), then commit, push, open a pull request and merge:
   ```bash
   git add . && git commit -m "feat: istio and bookinfo rebuildable from git" && git push -u origin phase-05/week-16-istio-install
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Worked answer: a README "Rebuild Istio" section
```markdown
## Rebuild Istio on lab-kubeadm
Prereqs: MetalLB installed (week 16 day 1), Gateway API standard CRDs at the version the Istio docs name.

1. kubectl config use-context lab-kubeadm
2. kubectl apply -f clusters/lab-kubeadm/metallb/pool.yaml
3. kubectl get crd gateways.gateway.networking.k8s.io || kubectl apply --server-side -f <standard-install.yaml for that version>
4. clusters/lab-kubeadm/istio/install.sh        # base, istiod, cni, ztunnel; version is set inside
5. kubectl apply -f clusters/lab-kubeadm/istio/telemetry-access-logs.yaml
6. kubectl apply -k apps/bookinfo/overlays/lab-kubeadm
7. Check: istioctl ztunnel-config workloads (HBONE), istioctl waypoint list -n default, curl http://<gateway IP>/productpage
```
:::

**Break/fix.** After the rebuild, remove the `istio.io/dataplane-mode` label from `default` by hand, then re-apply the overlay. Does your repo put it back?

```bash
kubectl label ns default istio.io/dataplane-mode-
kubectl apply -k apps/bookinfo/overlays/lab-kubeadm
kubectl get ns default --show-labels
```

:::details Break/fix answer (try it first)
Yes, if `namespace.yaml` with both labels is in the base's `resources:`. `kubectl apply -k` puts the label back and ztunnel re-captures the pods without restarts. If the label does *not* come back, your manifests don't contain it, and every future rebuild would leave Bookinfo silently outside the mesh. That gap is the lesson: fix it in git.
:::

### Check yourself
:::details In what order do the pieces have to go back, and why?
MetalLB and the pool, the Gateway API CRDs, then Istio (base, istiod, istio-cni, ztunnel), then Telemetry, then the app. Each step creates object types or services that the next one needs; out of order, `kubectl` refuses objects whose CRD doesn't exist yet, or ztunnel has no CNI agent or CA to work with.
:::

:::details What, if anything, did you have to do by hand that isn't in the repo?
Your own answer. Common ones: the `curl` test clients, the `outside` namespace, the Gateway API CRDs, MetalLB itself. Either add them to the repo or to the README's rebuild steps.
:::

:::details Which objects would you need to back up if Istio's own state mattered?
Almost none: Istio rebuilds proxy configuration and workload certificates from Kubernetes objects that are in git. The exception is the root CA in Secret `istio-ca-secret` in `istio-system`; keep it if other clusters or systems need to keep trusting the same CA.
:::

Docs: ambhelm book gwapi
