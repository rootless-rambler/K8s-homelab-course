---
phase: 5
name: Istio
weeks: Weeks 16 to 21
span: 6
cluster: lab-kubeadm
title: Secure, route and observe traffic without changing app code
art: p5
cka: no
links: istio amb ica
---
Secure, route and observe traffic between services without changing application code, in both of Istio's data plane modes.

## Intro
Ambient is where the project is investing: Istio 1.32 is current (released 9 November 2026; check the supported-releases page for the latest patch), ambient multi-network multicluster is beta in the docs, and the docs include a guide for migrating from sidecars to ambient. Learn ambient first, then sidecar mode for comparison. Run this phase on lab-kubeadm: K3s keeps its CNI files in non-standard locations, so follow the K3s notes in the Istio docs if you try it there.

## Concepts: What you need to understand

### What a mesh does
It moves cross-cutting network concerns (encryption, identity, retries, routing, telemetry) out of your apps and into infrastructure, so every service gets them the same way.

**How to learn this:** Anchor on three jobs, identity, encryption and traffic control, moved out of the app. Break it by labelling a namespace and watching `istioctl ztunnel-config workloads` change. Recall: name the three jobs without notes.

Docs: what

### istiod, the control plane
istiod watches Kubernetes and Istio resources, issues workload certificates and pushes configuration to the data plane.

**How to learn this:** Anchor on istiod as the brain, certificate authority and config pusher. Inspect `kubectl -n istio-system get pods` and `istioctl proxy-status`. Recall: say what happens to traffic if istiod is down.

Docs: arch

### Sidecar mode
An Envoy proxy runs beside every Pod and intercepts all its traffic. Full L7 features everywhere, but every Pod pays for a proxy and needs a restart to join.

**How to learn this:** Anchor on one Envoy per pod, injected at creation. Inspect the container list of a pod before and after labelling. Recall: say why a restart is needed to join.

Docs: side

### Ambient mode
A per-node `ztunnel` handles encrypted L4 traffic (mTLS over HBONE) for every enrolled Pod. Optional `waypoint` proxies add L7 features (HTTP routing, retries, L7 auth) only where you deploy them. No sidecars, no restarts.

**How to learn this:** Anchor on ztunnel as L4 per node and a waypoint as L7 per namespace. Inspect `istioctl ztunnel-config workloads` and `istioctl waypoint list`. Recall: say which one an HTTPRoute needs.

Docs: amb wp

### Identity is the ServiceAccount
Each workload gets a SPIFFE identity such as `spiffe://cluster.local/ns/default/sa/reviews`. AuthorizationPolicies match on these principals, not on IPs.

**How to learn this:** Anchor on the SPIFFE ID built from namespace and ServiceAccount. Inspect `istioctl ztunnel-config certificates`. Break it by changing a ServiceAccount and watching a policy stop matching.

Docs: isec authz

### Two routing APIs
Istio's own `VirtualService` and `DestinationRule`, and the Kubernetes Gateway API `Gateway` and `HTTPRoute`, which ambient waypoints use natively. Learn both and note the differences.

**How to learn this:** Anchor on Gateway API as the direction and VirtualService as Istio's own, equivalent for most jobs. Build the same canary twice and note the differences in `notes/routing-apis.md`.

Docs: itm igw

## Checklist: Optional: Istio Certified Associate
- ica: Decide on, and maybe sit, the ICA: about 120 minutes, 15 to 20 hands-on tasks, 68% pass mark, $250 per current guides. Traffic management and security carry most weight. Check which Istio version it uses. Docs: ica

## Commands: Commands and manifests

```bash Install ambient and enrol Bookinfo
istioctl install --set profile=ambient --skip-confirmation
# Gateway API CRDs: set GW to the version the Istio docs give
kubectl get crd gateways.gateway.networking.k8s.io || \
  kubectl apply -f https://github.com/kubernetes-sigs/gateway-api/releases/download/$GW/standard-install.yaml

kubectl apply -f samples/bookinfo/platform/kube/bookinfo.yaml
kubectl apply -f samples/bookinfo/platform/kube/bookinfo-versions.yaml
kubectl apply -f samples/bookinfo/gateway-api/bookinfo-gateway.yaml
kubectl label namespace default istio.io/dataplane-mode=ambient
istioctl waypoint apply -n default --enroll-namespace   # adds L7

# the Helm way
helm install istio-base istio/base -n istio-system --create-namespace
helm install istiod istio/istiod -n istio-system --set profile=ambient
helm install istio-cni istio/cni -n istio-system --set profile=ambient
helm install ztunnel istio/ztunnel -n istio-system
```

```yaml Strict mTLS and an L7 allow rule
apiVersion: security.istio.io/v1
kind: PeerAuthentication
metadata: {name: default, namespace: istio-system}
spec:
  mtls: {mode: STRICT}
---
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata: {name: reviews-get-only, namespace: default}
spec:
  targetRefs:                       # enforced by the waypoint (L7)
    - {kind: Service, group: "", name: reviews}
  action: ALLOW
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/default/sa/bookinfo-productpage"]
      to:
        - operation: {methods: ["GET"]}
```

```yaml Canary 90/10 with Gateway API
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata: {name: reviews, namespace: default}
spec:
  parentRefs:
    - {group: "", kind: Service, name: reviews, port: 9080}
  rules:
    - backendRefs:
        - {name: reviews-v1, port: 9080, weight: 90}
        - {name: reviews-v2, port: 9080, weight: 10}
```

```yaml The same with VirtualService, plus headers and retries
apiVersion: networking.istio.io/v1
kind: VirtualService
metadata: {name: reviews}
spec:
  hosts: [reviews]
  http:
    - match: [{headers: {end-user: {exact: jason}}}]
      route: [{destination: {host: reviews, subset: v2}}]
    - route:
        - {destination: {host: reviews, subset: v1}, weight: 90}
        - {destination: {host: reviews, subset: v2}, weight: 10}
      retries: {attempts: 3, perTryTimeout: 2s}
      timeout: 10s
---
apiVersion: networking.istio.io/v1
kind: DestinationRule
metadata: {name: reviews}
spec:
  host: reviews
  trafficPolicy:
    outlierDetection: {consecutive5xxErrors: 3, interval: 10s, baseEjectionTime: 30s}
  subsets:
    - {name: v1, labels: {version: v1}}
    - {name: v2, labels: {version: v2}}
```

```bash Diagnostics, sidecar mode and canary upgrade
istioctl analyze -A
istioctl proxy-status
istioctl ztunnel-config workloads
istioctl ztunnel-config certificates

kubectl label namespace legacy istio-injection=enabled   # sidecar mode
kubectl rollout restart deploy -n legacy                  # pods need a restart

istioctl install --set revision=canary --set profile=ambient
# move namespaces to the new revision, check, then remove the old one
```

## Gate: Secure mesh app
Deploy a multi-service app in the mesh with mTLS and an authorisation policy, canary a new version with weighted routing, and find and fix a broken mesh configuration using `istioctl`, all from manifests in git.

## Quiz: Check yourself
1. In ambient mode, what do you need for HTTP routing and L7 policy?
   - [x] A waypoint proxy
   - [ ] A sidecar in every Pod
   - [ ] Only ztunnel
   - [ ] A new CNI plugin
   Why: ztunnel handles L4 and mTLS; waypoints add L7 where you deploy them.
2. Which label turns on sidecar injection for a namespace?
   - [x] istio-injection=enabled
   - [ ] istio.io/dataplane-mode=ambient
   - [ ] mesh=on
   - [ ] sidecar.istio.io/inject=false
   Why: The ambient label is istio.io/dataplane-mode=ambient. Existing Pods need a restart to get a sidecar.
3. AuthorizationPolicy principals identify workloads by…
   - [x] Their ServiceAccount (SPIFFE identity)
   - [ ] Their Pod IP
   - [ ] Their node name
   - [ ] Their image tag
   Why: Identities come from certificates istiod issues per ServiceAccount, so they survive rescheduling.
4. Which command checks your mesh config for mistakes?
   - [x] istioctl analyze
   - [ ] istioctl install
   - [ ] kubectl explain
   - [ ] istioctl dashboard
   Why: analyze flags problems such as unlabelled namespaces, missing hosts and conflicting policies.
