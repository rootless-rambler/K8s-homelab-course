---
week: 5
phase: 2
title: Services and networking
short: Services and networking
cluster: lab-k3s
branch: phase-02/week-05-networking
summary: Service types, CoreDNS, Ingress and the Gateway API, and NetworkPolicy (K3s enforces it out of the box). Write a policy that blocks everything, open one path, and test it with a throwaway pod.
lede: Services and networking is 20% of the CKA and the base Istio builds on in phase 5. By Sunday you'll trace a request from a hostname to a pod through every layer, and lock a namespace down with NetworkPolicy.
links: svc dns ing gw np
---
Everything runs on lab-k3s. K3s gives you Traefik as the Ingress controller, ServiceLB for LoadBalancer Services, CoreDNS, and an embedded NetworkPolicy controller, so every object this week actually does something.

### Every week in phase 2
- Do the labs on lab-k3s and commit the manifests under `phase-02-cka-core/week-05/`.
- Practise with only the kubernetes.io docs open.
- Fix last week's break/fix scenario from `drills/` without notes, then add a new one.

## Day 1: Service types and endpoints
Goal: Create every Service type, see the endpoints behind each, and know which one to use when.

### Learn (25 min)
- A Service selects pods by label and gives them one stable virtual IP and DNS name. The EndpointSlice controller keeps a list of the ready pod IPs behind it, and kube-proxy on each node programs packet rules so traffic to the virtual IP reaches one of them.
- `ClusterIP` (the default) is reachable only inside the cluster. `NodePort` adds a port in the 30000 to 32767 range on every node. `LoadBalancer` adds an external address on top of a NodePort; on K3s, ServiceLB provides it by binding the port on the node itself.
- `port` is what clients connect to, `targetPort` is the container port (a number or a named port), and `nodePort` is the port on the node.
- A headless Service (`clusterIP: None`) has no virtual IP. DNS returns the pod IPs directly, which is what StatefulSets use for stable per-pod names. An `ExternalName` Service is just a DNS CNAME to an outside name.
- Only Ready pods appear as endpoints, so a failing readiness probe silently removes a pod from its Service.
- **How to learn this:**
  - **Anchor:** A Service is a selector that becomes EndpointSlices, and kube-proxy turns those into node rules ([ClusterIP](https://kubernetes.io/docs/concepts/services-networking/service/#type-clusterip), [NodePort](https://kubernetes.io/docs/concepts/services-networking/service/#type-nodeport), [headless](https://kubernetes.io/docs/concepts/services-networking/service/#headless-services)).
  - **Break it:** Make each Service type, then break the selector and the readiness probe in turn and compare the endpoint lists.
  - **Recall:** Say what `port`, `targetPort` and `nodePort` each mean, and which Service type has no virtual IP.
  - **Log in `notes/mistakes.md`:** Every case where a Service existed but traffic failed, with the endpoint state.
  - **Next:** Day 2 covers the names that resolve to these Services.
- **Tutorial (optional):** [Connect a Frontend to a Backend Using Services](https://kubernetes.io/docs/tasks/access-application-cluster/connecting-frontend-backend/). Go to: Creating the hello Service, then Creating the frontend. Why: a two-tier example where one Service reaches another by name. About 20 min.

### Do
1. Start the branch and a namespace with a small backend:
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-02/week-05-networking
   mkdir -p phase-02-cka-core/week-05 && cd $_
   kubectl create ns net && kubectl config set-context --current --namespace=net
   kubectl create deploy echo --image=registry.k8s.io/e2e-test-images/agnhost:2.53 --replicas=3 -- /agnhost netexec --http-port=8080
   ```
2. Write `svc.yaml` with three Services for `echo`: a ClusterIP `echo` on port 80 to the named container port `http` (add `name: http` and `containerPort: 8080` to the Deployment), a NodePort `echo-np` with `nodePort: 30080`, and a headless `echo-hl`. Apply it.
3. Compare them:
   ```bash
   kubectl get svc,endpointslices -o wide
   kubectl run t --rm -it --image=busybox:stable --restart=Never -- sh -c \
     'wget -qO- http://echo/hostname; echo; nslookup echo; nslookup echo-hl'
   curl -s http://127.0.0.1:30080/hostname; echo
   ```
   Run the `wget` a few times: the hostname changes as the Service balances across pods. `nslookup echo-hl` returns three addresses.
4. Make a LoadBalancer Service on port 8081 and see how K3s implements it:
   ```bash
   kubectl expose deploy echo --name=echo-lb --type=LoadBalancer --port=8081 --target-port=8080
   kubectl get svc echo-lb
   kubectl -n kube-system get pods -o wide | grep svclb
   sudo firewall-cmd --add-port=8081/tcp      # runtime only, gone after reload
   curl -s http://<server-ip>:8081/hostname
   ```
5. Break it on purpose: change the `echo` Service's selector to `app: echoo`. The Service still has an IP and a DNS name, but the EndpointSlice is empty and connections fail. Find it with `kubectl get endpointslices -l kubernetes.io/service-name=echo` and fix it.
6. Look at what kube-proxy built for the ClusterIP: `sudo iptables-save | grep -c KUBE-SVC` or, if your K3s uses nftables mode, `sudo nft list ruleset | grep -c echo`. You don't need to read the rules, just know they exist on every node.
7. Commit: `git add . && git commit -m "feat: service types lab"`.

:::details Stuck? Reference solution (write yours first)
```yaml svc.yaml
apiVersion: v1
kind: Service
metadata:
  name: echo
spec:
  selector: {app: echo}
  ports:
    - port: 80
      targetPort: http
---
apiVersion: v1
kind: Service
metadata:
  name: echo-np
spec:
  type: NodePort
  selector: {app: echo}
  ports:
    - port: 80
      targetPort: 8080
      nodePort: 30080
---
apiVersion: v1
kind: Service
metadata:
  name: echo-hl
spec:
  clusterIP: None
  selector: {app: echo}
  ports:
    - port: 8080
```
:::

### Check yourself
- A Service has an IP but no endpoints. Name two causes.
- What's the difference between `port`, `targetPort` and `nodePort`?
- What does DNS return for a headless Service, and who uses that?

Docs: svc epslice k3snet

## Day 2: CoreDNS and service discovery
Goal: Know exactly which names resolve from a pod and why, debug DNS from a throwaway pod, and customise CoreDNS on K3s.

### Learn (20 min)
- Every Service gets `name.namespace.svc.cluster.local`. Pods get a `/etc/resolv.conf` pointing at the cluster DNS Service with search domains `namespace.svc.cluster.local svc.cluster.local cluster.local`, so `echo` works from the same namespace and `echo.net` from any namespace.
- `ndots:5` means a name with fewer than five dots is tried against each search domain first. That's why external lookups from pods make several queries before the real one.
- CoreDNS runs as a Deployment in `kube-system` behind a Service named `kube-dns`, configured by a Corefile in a ConfigMap. Its `kubernetes` plugin answers cluster names and `forward` sends everything else to the node's resolvers.
- K3s manages its own CoreDNS manifest and overwrites edits to it. To customise it, create a ConfigMap named `coredns-custom` in `kube-system`: keys ending `.server` add new server blocks, and keys ending `.override` add lines inside the default block.
- A pod's `dnsPolicy` and `dnsConfig` change its resolver. `dnsPolicy: Default` uses the node's resolver and can't resolve Services at all.
- **How to learn this:**
  - **Anchor:** Cluster DNS is CoreDNS plus the search list in each pod's `resolv.conf` ([Services and Pods DNS](https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/#services)).
  - **Break it:** From a throwaway pod, resolve short, namespaced and fully qualified names. Set `dnsPolicy: Default` and watch Services stop resolving.
  - **Recall:** Write the full DNS name for a Service in another namespace, and explain what `ndots:5` does.
  - **Log in `notes/mistakes.md`:** Which name form worked from which namespace, and the CoreDNS customisation you made.
  - **Next:** Day 3 puts HTTP routing in front of these Services.
- **Tutorial (optional):** [Debugging DNS Resolution](https://kubernetes.io/docs/tasks/administer-cluster/dns-debugging-resolution/). Go to: Check the local DNS configuration first, then Check for errors in the DNS pod. Why: a checklist for testing DNS from a pod, from a different angle to your own lookups. About 15 min.

### Do
1. Look at DNS from a pod's point of view:
   ```bash
   kubectl run dns --image=busybox:stable --restart=Never -- sleep 3600
   kubectl exec dns -- cat /etc/resolv.conf
   kubectl exec dns -- nslookup echo
   kubectl exec dns -- nslookup echo.net.svc.cluster.local
   kubectl exec dns -- nslookup kubernetes.default
   ```
2. Resolve across namespaces. Create namespace `other` and a pod there, and work out which of `echo`, `echo.net` and `echo.net.svc` resolve from it.
3. Read the CoreDNS setup:
   ```bash
   kubectl -n kube-system get deploy,svc -l k8s-app=kube-dns
   kubectl -n kube-system get cm coredns -o jsonpath='{.data.Corefile}'
   kubectl -n kube-system logs -l k8s-app=kube-dns --tail=20
   ```
4. Add a custom zone so pods resolve `cp.lab.test` to the address your kubeadm load balancer will have in week 9:
   ```bash
   cat <<'EOF' | kubectl apply -f -
   apiVersion: v1
   kind: ConfigMap
   metadata:
     name: coredns-custom
     namespace: kube-system
   data:
     lab.server: |
       lab.test:53 {
         hosts {
           192.168.122.10 cp.lab.test
           fallthrough
         }
       }
   EOF
   kubectl -n kube-system rollout restart deploy coredns
   kubectl exec dns -- nslookup cp.lab.test
   ```
5. Break it on purpose: scale CoreDNS to zero (`kubectl -n kube-system scale deploy coredns --replicas=0`). Lookups time out, but `wget` to a Service IP still works: DNS and Service routing are separate layers. Scale it back to 1. (K3s may also restore it on its own when the server restarts.)
6. Write a pod with `dnsPolicy: Default` and confirm it can resolve `kubernetes.io` but not `echo.net`. Note it as a classic exam trap in `notes/week-05.md`.
7. Commit the custom ConfigMap and pods: `git add . && git commit -m "feat: coredns lab and custom lab.test zone"`.

### Check yourself
- From namespace `other`, why does `echo` fail but `echo.net` work?
- DNS is down but a Service IP works. Which components are fine and which is broken?
- Why shouldn't you edit the `coredns` ConfigMap directly on K3s?

Docs: dns dnsdebug k3snet

## Day 3: Ingress in depth
Goal: Route HTTP and HTTPS by host and path through Traefik, terminate TLS, and diagnose 404 and 503 answers.

### Learn (20 min)
- An Ingress is a set of HTTP routing rules: host, path, and the Service and port to send matching requests to. An Ingress controller (Traefik on K3s) watches Ingress objects and configures its proxy. Without a controller, Ingress objects do nothing.
- `pathType: Prefix` matches path segments (`/api` matches `/api/v1` but not `/apiv1`); `Exact` matches one path only. `ingressClassName` picks the controller when there's more than one.
- TLS: list hosts and a `secretName` under `spec.tls`. The Secret must be type `kubernetes.io/tls` in the same namespace as the Ingress.
- A 404 from the controller usually means no rule matched the host or path. A 503 or 502 usually means the rule matched but the backend Service has no ready endpoints or the wrong port.
- **How to learn this:**
  - **Anchor:** Ingress objects do nothing without a controller; on K3s that is Traefik, and its response code tells you which layer failed ([TLS](https://kubernetes.io/docs/concepts/services-networking/ingress/#tls)).
  - **Break it:** Provoke a 404 (wrong host) and a 503 (no ready endpoints) and note how the two look from `curl -v`. Add TLS with a self-made Secret.
  - **Recall:** Write an Ingress with host, path, `pathType` and TLS from memory.
  - **Log in `notes/mistakes.md`:** Each 404 and 503 with the actual cause.
  - **Next:** Day 4 shows the newer API that splits these roles.
- **Tutorial (optional):** [Networking Services | K3s](https://docs.k3s.io/networking/networking-services). Go to: Traefik Ingress Controller. Why: how K3s ships and configures the ingress controller you are using. About 5 min.

### Do
1. Deploy two small apps to route to:
   ```bash
   kubectl create deploy blue --image=registry.k8s.io/e2e-test-images/agnhost:2.53 -- /agnhost netexec --http-port=8080
   kubectl create deploy green --image=registry.k8s.io/e2e-test-images/agnhost:2.53 -- /agnhost netexec --http-port=8080
   kubectl expose deploy blue --port=80 --target-port=8080
   kubectl expose deploy green --port=80 --target-port=8080
   kubectl get ingressclass
   ```
2. Generate an Ingress with two hosts and a path split, then read the YAML before applying:
   ```bash
   kubectl create ingress colours --class=traefik \
     --rule="blue.lab.test/*=blue:80" \
     --rule="green.lab.test/*=green:80" \
     --rule="shop.lab.test/blue*=blue:80" \
     --rule="shop.lab.test/green*=green:80" $do > ingress.yaml
   kubectl apply -f ingress.yaml
   for h in blue green; do curl -s -H "Host: $h.lab.test" http://127.0.0.1/hostname; echo; done
   curl -s -H "Host: shop.lab.test" http://127.0.0.1/green/hostname; echo
   ```
3. Add TLS for `blue.lab.test` with a self-signed certificate:
   ```bash
   openssl req -x509 -nodes -newkey rsa:2048 -days 30 -subj "/CN=blue.lab.test" \
     -addext "subjectAltName=DNS:blue.lab.test" -keyout tls.key -out tls.crt
   kubectl create secret tls blue-tls --cert=tls.crt --key=tls.key && rm tls.key tls.crt
   # add to ingress.yaml under spec:  tls: [{hosts: [blue.lab.test], secretName: blue-tls}]
   kubectl apply -f ingress.yaml
   curl -sk --resolve blue.lab.test:443:127.0.0.1 https://blue.lab.test/hostname; echo
   ```
4. Break it on purpose, twice. First request `Host: nope.lab.test` and note the 404. Then scale `green` to 0 and request it: note the different status code. Write both in `notes/week-05.md` with the reason.
5. Point your desktop's `/etc/hosts` at the server for `blue.lab.test` and `green.lab.test` and open them in a browser (accept the self-signed certificate for blue).
6. Commit the Ingress (the TLS Secret stays out of git): `git add ingress.yaml && git commit -m "feat: host, path and TLS ingress"`.

### Check yourself
- Does `/api` with `pathType: Prefix` match `/apiv2`?
- An Ingress returns 503. Which object do you check first?
- What has to be true of the TLS Secret for the Ingress to use it?

Docs: ing ingctl k3snet

## Day 4: The Gateway API
Goal: Install a Gateway API implementation on K3s, and route traffic with a Gateway and HTTPRoutes, including a weighted split.

### Learn (25 min)
- The Gateway API splits Ingress into roles. A `GatewayClass` names a controller (set up by the platform team), a `Gateway` is an actual listener with ports and hostnames (owned by cluster operators), and `HTTPRoute`s attach to a Gateway and route to Services (owned by app teams).
- HTTPRoutes can match on path, headers, query parameters and method, split traffic by weight across backends, and modify requests, all without controller-specific annotations.
- A route attaches to a Gateway through `parentRefs`. The Gateway's `allowedRoutes` decides which namespaces may attach. Status conditions on both objects (`Accepted`, `Programmed`, `ResolvedRefs`) tell you whether it worked.
- The Gateway API is part of the CKA. Istio in phase 5 uses the same `HTTPRoute` type, so this week's practice carries straight over.
- This lab uses Envoy Gateway, because it installs cleanly with Helm next to Traefik. Its listener goes on port 8080 so it doesn't clash with Traefik's 80 and 443 on the same node.
- **How to learn this:**
  - **Anchor:** Gateway API separates roles: GatewayClass (platform), Gateway (operator) and HTTPRoute (app team), linked by `parentRefs`.
  - **Break it:** Point a route at a missing Service or the wrong Gateway and read the `Accepted` and `ResolvedRefs` conditions.
  - **Recall:** Name the three objects, who owns each, and write an HTTPRoute with a 90/10 weighted split.
  - **Log in `notes/mistakes.md`:** Which status condition told you the problem, and its message.
  - **Next:** Day 5 restricts who may speak to whom once routing works.
- **Tutorial (optional):** [Getting started with Gateway API](https://gateway-api.sigs.k8s.io/guides/). Go to: Installing a Gateway controller, then Installing Gateway API. Why: the project's own getting-started guide to the CRDs and controller steps. About 20 min.

### Do
1. Check whether Gateway API CRDs already exist, then install Envoy Gateway. Look up the current release on the Envoy Gateway site and use that version:
   ```bash
   kubectl get crd | grep gateway.networking.k8s.io
   EG=v1.0.0      # replace with the current Envoy Gateway release
   helm install eg oci://docker.io/envoyproxy/gateway-helm --version $EG \
     -n envoy-gateway-system --create-namespace
   kubectl -n envoy-gateway-system wait deploy/envoy-gateway --for=condition=Available --timeout=5m
   ```
   If K3s had already installed Gateway API CRDs, Helm leaves them in place. Check that their version is one Envoy Gateway supports.
2. Write `gateway.yaml` with a GatewayClass `eg` (controller `gateway.envoyproxy.io/gatewayclass-controller`) and a Gateway `lab-gw` in namespace `net` listening for HTTP on port 8080. Apply it and wait for `Programmed`:
   ```bash
   kubectl apply -f gateway.yaml
   kubectl get gatewayclass,gateway
   kubectl -n envoy-gateway-system get svc
   sudo firewall-cmd --add-port=8080/tcp
   ```
3. Write `routes.yaml`: an HTTPRoute `colours` for host `gw.lab.test` that sends `/blue` to `blue`, `/green` to `green`, and everything else split 80/20 between them. Test it:
   ```bash
   kubectl apply -f routes.yaml
   curl -s -H 'Host: gw.lab.test' http://127.0.0.1:8080/blue/hostname; echo
   for i in $(seq 20); do curl -s -H 'Host: gw.lab.test' http://127.0.0.1:8080/hostname; echo; done | sort | uniq -c
   ```
4. Add a header match: requests with `x-canary: yes` always go to `green`. Test it with `curl -H 'x-canary: yes'`.
5. Break it on purpose: change a backend's port to 81 in the route. Read `kubectl describe httproute colours` and find the `ResolvedRefs` condition that explains it. Fix it.
6. Compare with yesterday: write three lines in `notes/week-05.md` on what HTTPRoute can do without annotations that Ingress can't.
7. Commit: `git add gateway.yaml routes.yaml && git commit -m "feat: gateway api with envoy gateway"`.

:::details Stuck? Reference solution (write yours first)
```yaml gateway.yaml
apiVersion: gateway.networking.k8s.io/v1
kind: GatewayClass
metadata:
  name: eg
spec:
  controllerName: gateway.envoyproxy.io/gatewayclass-controller
---
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: lab-gw
  namespace: net
spec:
  gatewayClassName: eg
  listeners:
    - name: http
      protocol: HTTP
      port: 8080
      allowedRoutes:
        namespaces:
          from: Same
```
```yaml routes.yaml
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: colours
  namespace: net
spec:
  parentRefs:
    - name: lab-gw
  hostnames: ["gw.lab.test"]
  rules:
    - matches:
        - headers:
            - name: x-canary
              value: "yes"
      backendRefs:
        - {name: green, port: 80}
    - matches:
        - path: {type: PathPrefix, value: /blue}
      backendRefs:
        - {name: blue, port: 80}
    - matches:
        - path: {type: PathPrefix, value: /green}
      backendRefs:
        - {name: green, port: 80}
    - backendRefs:
        - {name: blue, port: 80, weight: 80}
        - {name: green, port: 80, weight: 20}
```
:::

### Check yourself
- Which Gateway API object would a platform team own, and which would an app team own?
- How does an HTTPRoute choose which Gateway it attaches to?
- Where do you look when a route is accepted but traffic still fails?

Docs: gw gwapi gwhttp envoygw

## Day 5: NetworkPolicy
Goal: Deny all traffic in a namespace, open exactly one path, and prove both with throwaway pods.

### Learn (25 min)
- Pods accept all traffic until a NetworkPolicy selects them. Once selected for ingress (or egress), only traffic that some policy allows is permitted. Policies are additive: there is no "deny" rule, only allows.
- `podSelector: {}` selects every pod in the namespace. A policy with `policyTypes: [Ingress]` and no ingress rules therefore blocks all incoming traffic.
- In a rule, `from` lists peers. Items in the list are ORed. Inside one item, a `namespaceSelector` and a `podSelector` together are ANDed ("pods with this label in namespaces with that label"). Getting a dash wrong turns AND into OR, which is a favourite exam trap.
- Blocking egress blocks DNS too. Every default-deny-egress needs a matching allow to `kube-dns` on UDP and TCP port 53.
- NetworkPolicy needs a CNI or controller that enforces it. K3s ships an embedded controller (based on kube-router), so policies work out of the box.
- **How to learn this:**
  - **Anchor:** Policies only allow, and a pod is open until some policy selects it ([selector behaviour](https://kubernetes.io/docs/concepts/services-networking/network-policies/#behavior-of-to-and-from-selectors)).
  - **Break it:** Apply default-deny, test with a labelled and an unlabelled pod, then add egress deny and watch DNS fail. Move one dash to turn AND into OR.
  - **Recall:** Write default-deny plus a single allow rule, and explain the AND versus OR dash difference.
  - **Log in `notes/mistakes.md`:** Every case where a policy blocked something you meant to allow.
  - **Next:** Day 6 combines routing, DNS and policy into one traced request.
- **Tutorial (optional):** [Declare Network Policy](https://kubernetes.io/docs/tasks/administer-cluster/declare-network-policy/). Go to: Limit access to the nginx service, then Define access label and test again. Why: a small allow-by-label example to test before you write your own policies. About 20 min.

### Do
1. Set up a three-tier namespace and a test pod outside it:
   ```bash
   kubectl create ns shop
   kubectl -n shop run web --image=nginx:stable -l app=web --expose --port=80
   kubectl -n shop run db --image=nginx:stable -l app=db --expose --port=80
   kubectl -n shop run other --image=busybox:stable -l app=other -- sleep 3600
   kubectl -n shop exec other -- nc -z -w 2 db 80 && echo open
   ```
2. Write `deny.yaml`, a default deny for all ingress in `shop`, apply it, and see everything close:
   ```bash
   kubectl apply -f deny.yaml
   kubectl -n shop exec other -- nc -z -w 2 db 80 && echo open || echo blocked
   ```
3. Write `web-to-db.yaml` that lets only pods labelled `app=web` reach `app=db` on TCP 80. Test from a pod with that label and one without:
   ```bash
   kubectl -n shop run t1 --rm -it --image=busybox:stable -l app=web --restart=Never -- nc -z -w 2 db 80 && echo open
   kubectl -n shop exec other -- nc -z -w 2 db 80 || echo blocked
   ```
4. Allow traffic from another namespace: let pods in any namespace labelled `team=frontend` reach `app=web` on port 80. Label a test namespace and check both directions.
5. Lock down egress for `app=db`: write a policy that allows only DNS to kube-dns. Prove that `db` can still resolve names but can't fetch anything from the internet:
   ```bash
   kubectl -n shop exec db -- getent hosts kubernetes.io && echo dns-ok
   kubectl -n shop exec db -- curl -s -m 3 -o /dev/null https://kubernetes.io && echo out || echo egress-blocked
   ```
6. Break it on purpose: in step 4's policy, add a dash before `podSelector` so the namespace and pod selectors become two separate peers. Work out what that now allows (much more than you meant), then put it back.
7. Commit all policies: `git add . && git commit -m "feat: default deny and one open path"`.

:::details Stuck? Reference solution (write yours first)
```yaml deny.yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny-ingress
  namespace: shop
spec:
  podSelector: {}
  policyTypes: [Ingress]
```
```yaml web-to-db.yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: web-to-db
  namespace: shop
spec:
  podSelector:
    matchLabels: {app: db}
  policyTypes: [Ingress]
  ingress:
    - from:
        - podSelector:
            matchLabels: {app: web}
      ports:
        - {protocol: TCP, port: 80}
```
```yaml frontend-to-web.yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: frontend-to-web
  namespace: shop
spec:
  podSelector:
    matchLabels: {app: web}
  policyTypes: [Ingress]
  ingress:
    - from:
        - namespaceSelector:
            matchLabels: {team: frontend}
      ports:
        - {protocol: TCP, port: 80}
```
```yaml db-egress-dns-only.yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: db-egress-dns-only
  namespace: shop
spec:
  podSelector:
    matchLabels: {app: db}
  policyTypes: [Egress]
  egress:
    - to:
        - namespaceSelector:
            matchLabels: {kubernetes.io/metadata.name: kube-system}
          podSelector:
            matchLabels: {k8s-app: kube-dns}
      ports:
        - {protocol: UDP, port: 53}
        - {protocol: TCP, port: 53}
```
:::

### Check yourself
- A namespace has no NetworkPolicies. What traffic is allowed?
- In a `from` list, what's the difference between one item with both selectors and two items with one each?
- You added default-deny-egress and the app broke instantly. What did you forget?

Docs: np npdecl

## Day 6 (weekend): Trace a request end to end, then timed drills
Goal: Follow one request from a hostname to a container through every layer, fix a broken chain, and do networking tasks against the clock. Allow about 3 hours.

### Learn (15 min)
- The path of a browser request on lab-k3s: DNS on your desktop gives the node IP, ServiceLB's port on the node hands it to Traefik, Traefik matches an Ingress rule and picks an endpoint of the Service, and the packet goes to the pod IP through the CNI (Flannel on K3s).
- When something fails, test each hop from the inside out: the pod itself (`kubectl exec ... wget localhost`), the pod IP, the Service name, then the Ingress. The first hop that fails is where the problem is.
- **How to learn this:**
  - **Anchor:** A request crosses DNS, node port, Traefik, Service, endpoint and pod; the first failing hop is the problem.
  - **Break it:** Break one layer at a time (host, Ingress backend, selector, policy) and locate each from the inside out.
  - **Recall:** Name each hop in order without notes, then fix a chain someone else broke.
  - **Log in `notes/mistakes.md`:** The hop and the test command that exposed it, for each break.
  - **Next:** Week 6 covers where the data lives when the pod goes away.

### Do
1. Build a chain to break: in namespace `chain`, a Deployment `app` (agnhost on 8080, 2 replicas), a Service `app`, an Ingress for `chain.lab.test`, and a NetworkPolicy that allows ingress to `app` only from the Traefik pods in `kube-system`. Check it works with `curl -H 'Host: chain.lab.test' http://127.0.0.1/hostname`.
2. Trace each hop and write down the command you used for each:
   ```bash
   kubectl -n chain get pods -o wide
   kubectl -n chain exec deploy/app -- wget -qO- localhost:8080/hostname
   kubectl -n chain get endpointslices
   kubectl -n kube-system get pods -l app.kubernetes.io/name=traefik -o wide
   kubectl -n chain describe ingress app
   ```
3. Ask yourself, or someone else, to break one thing at a time while you look away: the Service `targetPort`, the Ingress host, the readiness probe path, the policy's namespace label, the pod label. Fix each with the hop-by-hop method and note how long it took.
4. Timed drills, docs only, in a fresh namespace each time:
   - Expose Deployment `api` (create it first) as a NodePort on 30090. (3 min)
   - Create an Ingress for `api.lab.test` path `/v1` to Service `api` port 80. (4 min)
   - Create a Gateway and an HTTPRoute that sends 90% to `api` and 10% to `api-next`. (8 min)
   - Deny all ingress in the namespace except to pods labelled `role=public` on port 80. (6 min)
   - From a pod, find the full DNS name of the Service `api` and the IP it resolves to. (2 min)
5. Write the drills and your solutions into `drills/networking/` (tasks) and `drills/solutions/networking/` (solutions), add a break/fix scenario for next week (`drills/breakfix/03-ingress-503.md`), and fix last week's scenario from memory.
6. Write `notes/week-05.md`, commit, push, open a pull request with what you learned, and merge it:
   ```bash
   cd ~/k8s-lab
   git add . && git commit -m "drill: networking tasks and request trace" && git push -u origin phase-02/week-05-networking
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Stuck? Reference solution for the chain policy and drills
```yaml allow-traefik.yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-traefik
  namespace: chain
spec:
  podSelector:
    matchLabels: {app: app}
  policyTypes: [Ingress]
  ingress:
    - from:
        - namespaceSelector:
            matchLabels: {kubernetes.io/metadata.name: kube-system}
          podSelector:
            matchLabels: {app.kubernetes.io/name: traefik}
      ports:
        - {protocol: TCP, port: 8080}
```
```bash
k create deploy api --image=nginx:stable && k expose deploy api --type=NodePort --port=80 $do > np.yaml
# set nodePort: 30090 under ports, then apply
k create ingress api --class=traefik --rule="api.lab.test/v1*=api:80"
k run t --rm -it --image=busybox:stable --restart=Never -- nslookup api
# public-only: default deny (podSelector {}) plus a policy selecting role=public
# with ingress: [{ports: [{port: 80}]}]  (no from = from anywhere)
```
:::

### Check yourself
- Name every component a request passes through between your browser and the container on lab-k3s.
- Why does a NetworkPolicy port refer to 8080 when the Service port is 80?
- Which hop do you test first when an Ingress returns 503, and why?

Docs: dbgsvc svc ing np
