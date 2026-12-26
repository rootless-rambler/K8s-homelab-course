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
Everything runs on lab-k3s. This week is about how things talk to each other: how one pod finds another, how the outside world reaches your apps, and how you stop pods talking when they should not. K3s gives you Traefik as the Ingress controller, ServiceLB for LoadBalancer Services, CoreDNS, and an embedded NetworkPolicy controller, so every object this week actually does something.

Each day has the same shape as week 1: **Learn** (plain-English teaching, read it first), **Do** (steps, each with what you should see), **Check yourself** (answers hidden until you click). If a day needs a page on another website, a box at the top of the day says so in bold. Links at the bottom are optional extras.

The steps spell out `kubectl`, but the worked answers use the shortcuts from week 2: `k` for `kubectl`, `$do` for `--dry-run=client -o yaml` and `$now` for `--force --grace-period=0`. If a new terminal says `k: command not found` or `$do` expands to nothing, add the speed setup lines from week 2 (the `alias k=kubectl` block) to `~/.bashrc` again and run `source ~/.bashrc`.

### This week's git habit
- Do the labs on lab-k3s and commit the manifests under `phase-02-cka-core/week-05/`.
- Practise with only the kubernetes.io docs open when you do the drills.
- Fix last week's break/fix scenario from `drills/` without notes, then add a new one.
- Every day ends with a commit on the branch `phase-02/week-05-networking`; the weekend merges it.

## Day 1: Service types and endpoints
Goal: Create every Service type, see the endpoints behind each, and know which one to use when.

:::note
**Outside reading needed today: none.** Everything is on this page. The optional tutorial at the bottom is only an extra.
:::

### Learn (25 min)

#### The problem a Service solves
In week 1 you saw that pods come and go, and every replacement gets a new IP address. If your web pods need to call a database pod, they cannot write its IP address into a config file: it will be wrong by tomorrow. You need one stable address that always leads to "a working copy of the database", whichever pods exist at that moment.

#### The analogy: a call-forwarding number
Imagine a company with one public phone number. Nobody sits at that number. Instead the phone company has a rule: "when someone dials this number, forward the call to one of these three desks". Staff leave, new staff join, and the phone company updates the list of desks, but the number printed on the business card never changes.

A **Service** is that number. Where the analogy breaks down: the number is just a made-up IP address that no machine owns. You cannot `ping` it, because nothing is listening there. It only works because every node has forwarding rules that rewrite "traffic for the Service IP" into "traffic for one real pod IP".

#### How it works, step by step
```text From a Service to a pod
 1. You create a Service with a selector:      app=echo
 2. A controller looks for READY pods whose labels match and writes their
    IP:port into an EndpointSlice (the "list of desks")
 3. kube-proxy (a program on every node) watches Services and EndpointSlices
    and writes packet-forwarding rules on that node
 4. A pod sends traffic to the Service IP 10.43.x.x:80
 5. The node's rules swap that address for one pod's IP:8080 and the packet
    goes there. The rule picks one at random, which is the load balancing
```
Two details matter a lot when you debug. First, only **Ready** pods are in the list, so a pod that fails its readiness check quietly disappears from the Service. Second, if the selector matches nothing, the Service still exists with an IP and a DNS name, but the list is empty and every connection fails. "Service exists but nothing answers" almost always means "empty endpoint list".

#### Three ports, three meanings
| Field | Meaning |
|---|---|
| `port` | The port clients use when they call the Service (the number on the business card) |
| `targetPort` | The port the container really listens on. A number, or the name of a port declared in the pod |
| `nodePort` | Only for NodePort Services: a port opened on every node, in the range 30000 to 32767 |

#### Service types
| Type | What you get |
|---|---|
| `ClusterIP` (default) | A virtual IP reachable only from inside the cluster |
| `NodePort` | A ClusterIP, plus a port on every node's own IP that forwards to it |
| `LoadBalancer` | A NodePort, plus a request for an external address. On a cloud, the cloud makes one. On K3s, a built-in helper called **ServiceLB** does it by running a tiny pod on the node that listens on your port |
| headless (`clusterIP: None`) | No virtual IP at all. DNS returns the pod IPs directly. StatefulSets use this to give each pod its own name (week 6) |
| `ExternalName` | Not a proxy: just a DNS alias (a CNAME) to a name outside the cluster |

#### A Service manifest, line by line
```yaml svc.yaml (the first Service)
apiVersion: v1
kind: Service
metadata:
  name: echo            # becomes the DNS name "echo"
spec:
  selector: {app: echo} # send to Ready pods wearing the label app=echo
  ports:
    - port: 80          # clients call echo:80
      targetPort: http  # the pod's port NAMED "http" (see the Deployment below)
```
Using a named port means you can change the container's port number later and only edit the pod, not every Service.

#### Words you just met
| Word | Meaning |
|---|---|
| Endpoint / EndpointSlice | The live list of pod IP:port pairs behind a Service |
| kube-proxy | The program on each node that turns Services into forwarding rules |
| Virtual IP | An address that no machine owns; rules rewrite it to a real one |
| Headless Service | A Service with no virtual IP, only DNS records for the pods |
| ServiceLB | K3s's built-in LoadBalancer helper |

### Do
1. **Start the branch and a namespace.** `cd $_` means "go into the folder I just made". The last command makes `net` your default namespace, so you can drop `-n net` from commands. If a command later says "No resources found", check which namespace you are in (the last command of this step shows it).
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-02/week-05-networking
   mkdir -p phase-02-cka-core/week-05 && cd $_
   kubectl create ns net && kubectl config set-context --current --namespace=net
   ```
   If `git pull` complains that there is no remote tracking branch, you have not pushed `main` yet. Push it once and carry on:
   ```bash
   git push -u origin main
   ```
   To check which namespace you are in at any time:
   ```bash
   kubectl config view --minify | grep namespace
   ```

2. **Create something to point Services at.** Save this as `deploy.yaml` and apply it. It is three copies of a tiny test web server (`agnhost`) that answers `/hostname` with the pod's own name, which lets you see which pod served you:
   ```yaml deploy.yaml
   apiVersion: apps/v1
   kind: Deployment
   metadata:
     name: echo
   spec:
     replicas: 3
     selector:
       matchLabels: {app: echo}
     template:
       metadata:
         labels: {app: echo}        # the label the Services will select
       spec:
         containers:
           - name: agnhost
             image: registry.k8s.io/e2e-test-images/agnhost:2.53
             args: ["netexec", "--http-port=8080"]
             ports:
               - name: http          # the NAME the Service's targetPort uses
                 containerPort: 8080
   ```
   ```bash
   kubectl apply -f deploy.yaml
   kubectl get pods -o wide
   ```
   You should see three pods, `1/1 Running`, each with its own IP:
   ```text Expected output, roughly
   NAME                    READY   STATUS    RESTARTS   AGE   IP           NODE
   echo-6d8f9c7b5d-4xk2p   1/1     Running   0          20s   10.42.0.31   rocky1
   echo-6d8f9c7b5d-m8w7z   1/1     Running   0          20s   10.42.0.32   rocky1
   echo-6d8f9c7b5d-tq5nd   1/1     Running   0          20s   10.42.0.33   rocky1
   ```
   If the image pull stalls (`ImagePullBackOff`), describe a pod to see why. Usually it is a network problem on the host or a typo in the tag:
   ```bash
   kubectl describe pod -l app=echo
   ```

3. **Write three Services.** Put them in one `svc.yaml`, separated by a line containing only `---`. The first is shown above. Write the other two yourself: a NodePort called `echo-np` (port 80 to targetPort 8080, `nodePort: 30080`) and a headless Service called `echo-hl` (`clusterIP: None`, port 8080). The reference solution is at the end of the day, but try first. Apply and compare:
   ```bash
   kubectl apply -f svc.yaml
   kubectl get svc,endpointslices -o wide
   ```
   You should see:
   ```text Expected output, roughly
   NAME            TYPE        CLUSTER-IP     EXTERNAL-IP   PORT(S)        SELECTOR
   service/echo    ClusterIP   10.43.18.204   <none>        80/TCP         app=echo
   service/echo-hl ClusterIP   None           <none>        8080/TCP       app=echo
   service/echo-np NodePort    10.43.77.9     <none>        80:30080/TCP   app=echo

   NAME                  ADDRESSTYPE   PORTS   ENDPOINTS                         AGE
   echo-7kq2c            IPv4          8080    10.42.0.31,10.42.0.32,10.42.0.33  30s
   echo-hl-p4m9x         IPv4          8080    10.42.0.31,10.42.0.32,10.42.0.33  30s
   echo-np-w2zrd         IPv4          8080    10.42.0.31,10.42.0.32,10.42.0.33  30s
   ```
   How to read it: `echo` has a virtual IP (`10.43...`, from the Services range in the baseline). `echo-hl` shows `None`: no virtual IP. `80:30080/TCP` means "Service port 80, node port 30080". Each Service has its own EndpointSlice, and every slice's ENDPOINTS column holds the three pod IPs from step 2. They match. (The slice name suffixes will differ.)

4. **Call them from inside the cluster.** A throwaway pod: `--rm` deletes it when it exits, `-it` attaches your terminal, `--restart=Never` makes it a plain pod rather than a Deployment.
   ```bash
   kubectl run t --rm -it --image=busybox:stable --restart=Never -- sh -c \
     'for i in 1 2 3 4 5; do wget -qO- http://echo/hostname; echo; done; nslookup echo; nslookup echo-hl'
   ```
   You should see five pod names, varying (the Service picks a pod each time), and then DNS answers. `nslookup echo` returns one address (the virtual IP). `nslookup echo-hl` returns three addresses, the pod IPs themselves. That is the whole difference with a headless Service. If `wget` hangs, look for an empty ENDPOINTS column:
   ```bash
   kubectl get endpointslices
   ```
   If you see `pod t already exists`, delete the leftover:
   ```bash
   kubectl delete pod t
   ```

5. **Reach the NodePort from the host.** This works because kube-proxy opened port 30080 on the node:
   ```bash
   curl -s http://127.0.0.1:30080/hostname; echo
   ```
   You should see one pod name. Run it a few times. From another computer you would use the server's IP and open the port in firewalld first (you did the same in week 1).

6. **Make a LoadBalancer Service and see how K3s builds it.**
   ```bash
   kubectl expose deploy echo --name=echo-lb --type=LoadBalancer --port=8081 --target-port=8080
   kubectl get svc echo-lb
   kubectl -n kube-system get pods -o wide | grep svclb
   ```
   You should see an EXTERNAL-IP equal to your node's IP (after a few seconds; `<pending>` for a moment is normal), and a new `svclb-echo-lb-...` pod in `kube-system`. That pod is ServiceLB: it listens on port 8081 on the node and forwards to the Service. On a cloud, the same YAML would get a cloud load balancer instead. Now open the port and test (use your host's IP from `hostname -I`):
   ```bash
   sudo firewall-cmd --add-port=8081/tcp      # runtime only: gone after a reload or reboot
   curl -s http://192.168.1.50:8081/hostname; echo
   ```
   If the `curl` hangs but works against `127.0.0.1`, the firewall rule is the culprit.

7. **Break it on purpose, twice.** First, edit the `echo` Service in `svc.yaml`: change the selector to `app: echoo` (a typo) and apply.
   ```bash
   kubectl apply -f svc.yaml
   kubectl get endpointslices -l kubernetes.io/service-name=echo
   kubectl run t --rm -it --image=busybox:stable --restart=Never -- wget -qO- -T 3 http://echo/hostname
   ```
   The slice now shows `<unset>` under ENDPOINTS and `wget` fails (`Connection refused` or a timeout). The pods are fine and the Service still has an IP. It just cannot find any pods, because no pod has the label `echoo`. Put the selector back and apply again; the three addresses return within a second or two.

   Second, break readiness. A readiness probe is a health check; a pod that fails it stays running but is removed from Services.
   ```bash
   kubectl patch deploy echo -p '{"spec":{"template":{"spec":{"containers":[{"name":"agnhost","readinessProbe":{"httpGet":{"path":"/nope","port":8080}}}]}}}}'
   kubectl get pods
   kubectl get endpointslices -l kubernetes.io/service-name=echo
   ```
   You will see one new pod stuck at `0/1 Running`, while the old pods are still serving. That is the rolling update protecting you: it will not remove old pods until a new one is Ready. This teaches that a failing readiness probe keeps a pod out of the endpoints, even though the pod says `Running`. Undo it, and wait until the pod list shows all three `1/1`:
   ```bash
   kubectl rollout undo deploy/echo
   kubectl get pods
   ```

8. **Peek at what kube-proxy built.** You do not need to read the rules, only to know they exist on every node:
   ```bash
   sudo iptables-save | grep -c KUBE-SVC
   ```
   You should see a number in the dozens. If `iptables-save` is not installed on the host, try this instead (the rule names are the same but K3s's firewall tooling varies by version, so treat this step as "look if it works"):
   ```bash
   sudo nft list ruleset | grep -c KUBE-SVC
   ```

9. **Commit.** Write two lines in `notes/week-05.md` on what each Service type gave you, then:
   ```bash
   cd ~/k8s-lab && git add phase-02-cka-core notes && git commit -m "feat(week-05): service types lab"
   ```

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
:::details A Service has an IP but no endpoints. Name two causes.
The selector matches no pods (a label typo is the classic), or the matching pods are not Ready (a failing readiness probe, or the pods are still starting). Check with:

```bash
kubectl get endpointslices -l kubernetes.io/service-name=<name>
kubectl get pods --show-labels
```
:::

:::details What is the difference between `port`, `targetPort` and `nodePort`?
`port` is what clients call on the Service. `targetPort` is the container's port that traffic is forwarded to (a number or a named port). `nodePort` is the port opened on every node for a NodePort or LoadBalancer Service, in the range 30000 to 32767.
:::

:::details What does DNS return for a headless Service, and who uses that?
The pod IPs directly, one record per ready pod, instead of a single virtual IP. StatefulSets use it so each pod gets its own stable DNS name (week 6).
:::

Docs: svc epslice k3snet

Extra reading (optional): [Connect a Frontend to a Backend Using Services](https://kubernetes.io/docs/tasks/access-application-cluster/connecting-frontend-backend/), about 20 minutes, a two-tier example where one Service reaches another by name.

## Day 2: CoreDNS and service discovery
Goal: Know exactly which names resolve from a pod and why, debug DNS from a throwaway pod, and customise CoreDNS on K3s.

:::note
**Outside reading needed today: none.** Everything is on this page. The optional DNS debugging guide at the bottom is an extra.
:::

### Learn (20 min)

#### The problem
Day 1 gave you a stable Service IP such as `10.43.18.204`. That is stable, but still not something a human wants to put in a config file. You want to type `http://echo`. Something has to turn the name `echo` into the IP. That something is cluster DNS.

#### The analogy: a phone book with a "same building" shortcut
DNS is a phone book. Inside an office building, you call a colleague by first name ("Sam"), and the switchboard assumes you mean Sam in your own department. To call Sam in another department you say "Sam in Finance". For someone in another company you give the full name.

Kubernetes works the same way. The full name of a Service is `echo.net.svc.cluster.local`: Service `echo`, in namespace `net`, a Service (`svc`), in the cluster whose domain is `cluster.local`. Your pod's resolver tries shorter names by adding endings to them. Where the analogy breaks: the phone book here is not a book someone maintains. It is generated automatically from the Services and pods that exist right now.

#### How a lookup really works
```text What happens when a pod looks up "echo"
 1. The pod's /etc/resolv.conf says: ask the DNS server at 10.43.0.10
    and, if a name is short, try these endings first:
        net.svc.cluster.local   svc.cluster.local   cluster.local
 2. The resolver asks: "echo.net.svc.cluster.local?"
 3. CoreDNS, the DNS server, checks the cluster's Services, finds echo in net,
    and answers with its ClusterIP
 4. The pod connects to that IP, and kube-proxy rules (Day 1) take over
```
Because the first ending is the pod's own namespace, `echo` works for a pod in `net`. From another namespace you must say `echo.net`, because that pod's first ending would be its own namespace, where there is no `echo`.

**`ndots:5`** is a line in `resolv.conf`. It means: "if the name has fewer than 5 dots, try it with each ending added before trying it as written". So a lookup for `kubernetes.io` (one dot) first tries `kubernetes.io.net.svc.cluster.local`, then `kubernetes.io.svc.cluster.local`, and so on, each failing, before the real answer. That is why external lookups from pods make several queries. It is normal, not a bug.

#### Who is CoreDNS
CoreDNS is an ordinary Deployment in `kube-system`, behind a Service called `kube-dns` (the `10.43.0.10` above). Its settings live in a file called the **Corefile**, stored in a ConfigMap. Its `kubernetes` plugin answers cluster names, and its `forward` plugin sends everything else to the node's own resolvers.

K3s installs CoreDNS from its own manifest and puts it back if you edit it. So you must not edit the `coredns` ConfigMap. K3s gives you a safe hook instead: a ConfigMap named `coredns-custom` in `kube-system`. A key ending in `.server` is added as a whole new server block. A key ending in `.override` is added inside the main block.

```yaml coredns-custom (annotated)
apiVersion: v1
kind: ConfigMap
metadata:
  name: coredns-custom      # exactly this name; K3s's CoreDNS looks for it
  namespace: kube-system
data:
  lab.server: |             # ends in .server: becomes its own server block
    lab.test:53 {           # answer questions about names ending in lab.test
      hosts {               # a tiny built-in phone book
        192.168.122.10 cp.lab.test
        fallthrough         # for other names, carry on instead of failing
      }
    }
```

One more setting: a pod's `dnsPolicy`. The default is `ClusterFirst`, which means "use cluster DNS". Confusingly, the value called `Default` means "use the node's resolver instead", which cannot see Services at all.

#### Words you just met
| Word | Meaning |
|---|---|
| CoreDNS | The DNS server of the cluster, a Deployment in `kube-system` |
| FQDN | Fully qualified domain name: the whole name, for example `echo.net.svc.cluster.local` |
| search domains | The endings a resolver tries on short names |
| `ndots` | The dot count under which a name counts as "short" |
| Corefile | CoreDNS's settings file, kept in a ConfigMap |

### Do
This uses the `echo` Service from yesterday. If you deleted it, recreate it first, from `phase-02-cka-core/week-05/`:

```bash
kubectl apply -f deploy.yaml -f svc.yaml
```

1. **Look at DNS from inside a pod.** Start a long-lived busybox pod and run lookups in it:
   ```bash
   kubectl run dns --image=busybox:stable --restart=Never -- sleep 3600
   kubectl exec dns -- cat /etc/resolv.conf
   kubectl exec dns -- nslookup echo
   kubectl exec dns -- nslookup echo.net.svc.cluster.local
   kubectl exec dns -- nslookup kubernetes.default
   ```
   You should see something like:
   ```text Expected output, roughly
   search net.svc.cluster.local svc.cluster.local cluster.local
   nameserver 10.43.0.10
   options ndots:5

   Server:    10.43.0.10
   Address:   10.43.0.10:53
   Name:      echo.net.svc.cluster.local
   Address:   10.43.18.204
   ```
   Read it: `nameserver 10.43.0.10` is the `kube-dns` Service. The answer for `echo` is the full name plus the Service's ClusterIP, the same number `kubectl get svc echo` shows. `kubernetes.default` is the API server's own Service, which exists in every cluster. Your resolv.conf may also have an extra host search line after the three endings. If `nslookup` says `can't resolve`, DNS is the problem; go to step 5 to see how to tell DNS from routing.

2. **Resolve across namespaces.** Make a second namespace with its own pod:
   ```bash
   kubectl create ns other
   kubectl -n other run dns2 --image=busybox:stable --restart=Never -- sleep 3600
   kubectl -n other exec dns2 -- nslookup echo
   kubectl -n other exec dns2 -- nslookup echo.net
   kubectl -n other exec dns2 -- nslookup echo.net.svc
   ```
   Before you run them, predict which work. The first fails (`NXDOMAIN`, "can't resolve"): `echo` becomes `echo.other.svc.cluster.local` and there is no such Service. The second and third work, because adding `.svc.cluster.local` or `.cluster.local` completes the name. Whenever one Service calls another in a different namespace, use at least `name.namespace`.

3. **Read the CoreDNS setup:**
   ```bash
   kubectl -n kube-system get deploy,svc -l k8s-app=kube-dns
   kubectl -n kube-system get cm coredns -o jsonpath='{.data.Corefile}'
   kubectl -n kube-system logs -l k8s-app=kube-dns --tail=20
   ```
   You should see a Deployment `coredns` and a Service `kube-dns` with CLUSTER-IP `10.43.0.10`. The Corefile text has a block `.:53 { ... kubernetes cluster.local ... forward . /etc/resolv.conf ... }`: the `kubernetes` line answers cluster names and the `forward` line sends everything else upwards. The logs are usually quiet unless something is wrong.

4. **Add a custom zone.** Pretend your kubeadm cluster's load balancer will have the address `192.168.122.10` (it does, in week 9, from the baseline page) and give it a practice name. Save the ConfigMap shown above as `coredns-custom.yaml` and apply it, then restart CoreDNS so it reads the new file:
   ```bash
   kubectl apply -f coredns-custom.yaml
   kubectl -n kube-system rollout restart deploy coredns
   kubectl -n kube-system rollout status deploy coredns
   kubectl exec dns -- nslookup cp.lab.test
   ```
   You should see `Address: 192.168.122.10`. (`cp.lab.test` is only a practice name here. The real kubeadm endpoint name in later weeks is `cp.lab`, see the baseline page.) If you get `NXDOMAIN`, CoreDNS did not pick up the config. Look for a syntax error in its log, and re-check the indentation under `lab.server: |`:
   ```bash
   kubectl -n kube-system logs deploy/coredns
   ```

5. **Break it on purpose: kill DNS, keep routing.** Scale CoreDNS to zero and test both layers:
   ```bash
   kubectl -n kube-system scale deploy coredns --replicas=0
   kubectl exec dns -- nslookup echo
   IP=$(kubectl get svc echo -o jsonpath='{.spec.clusterIP}'); echo $IP
   kubectl exec dns -- wget -qO- -T 3 http://$IP/hostname
   ```
   The name lookup times out, but the request to the raw IP works. The lesson: DNS and Service routing are separate layers. When something fails, test the name and then the IP, and you know which layer is broken. Now put it back:
   ```bash
   kubectl -n kube-system scale deploy coredns --replicas=1
   kubectl -n kube-system rollout status deploy coredns
   ```
   (K3s may also restore it by itself if the server restarts. Either way, check that `nslookup echo` works again before moving on, or everything else this week will behave strangely.)

6. **Try `dnsPolicy: Default`.** Save and apply this pod, then look up one external and one internal name:
   ```yaml nodns.yaml
   apiVersion: v1
   kind: Pod
   metadata:
     name: nodns
   spec:
     dnsPolicy: Default     # use the NODE's resolver, not cluster DNS
     containers:
       - name: c
         image: busybox:stable
         command: ["sleep", "3600"]
   ```
   ```bash
   kubectl apply -f nodns.yaml
   kubectl exec nodns -- nslookup kubernetes.io
   kubectl exec nodns -- nslookup echo.net.svc.cluster.local
   ```
   The first works (the node's resolver knows the internet), the second fails (the node's resolver has never heard of cluster names). Write this in `notes/week-05.md` as a classic exam trap: the value called `Default` is not the default.

7. **Clean up and commit.** Remove the practice pods, keep the ConfigMap in git:
   ```bash
   kubectl delete pod dns nodns; kubectl -n other delete pod dns2
   cd ~/k8s-lab && git add phase-02-cka-core notes && git commit -m "feat(week-05): coredns lab and custom lab.test zone"
   ```

### Check yourself
:::details From namespace `other`, why does `echo` fail but `echo.net` work?
The resolver adds `other.svc.cluster.local` first to the short name `echo`, and there is no Service called `echo` in `other`. `echo.net` has a dot, and the resolver completes it as `echo.net.svc.cluster.local`, which exists.
:::

:::details DNS is down but a Service IP still works. Which components are fine and which is broken?
CoreDNS is broken (or unreachable). The Service, its endpoints and kube-proxy are fine, because they do not use DNS. That is why you test by IP to separate the layers.
:::

:::details Why should you not edit the `coredns` ConfigMap directly on K3s?
K3s owns that manifest and re-applies it, which overwrites your edit. Put customisations in the `coredns-custom` ConfigMap instead (`.server` keys for new zones, `.override` keys for lines inside the main block).
:::

Docs: dns dnsdebug k3snet

Extra reading (optional): [Debugging DNS Resolution](https://kubernetes.io/docs/tasks/administer-cluster/dns-debugging-resolution/), about 15 minutes, a checklist for testing DNS from a pod.

## Day 3: Ingress in depth
Goal: Route HTTP and HTTPS by host and path through Traefik, terminate TLS, and diagnose 404 and 503 answers.

:::note
**Outside reading needed today: none.** Everything is on this page. The K3s Traefik page at the bottom is an optional extra.
:::

### Learn (20 min)

#### The problem
A Service of type LoadBalancer or NodePort gives you one outside door per app. Ten apps means ten odd port numbers. People want `https://shop.example.com` and `https://blog.example.com` to arrive at the same server on the ordinary web ports, and then be sent to the right app depending on the website name they typed.

#### The analogy: the building receptionist
You walk into an office block and say "I'm here for Finance". The receptionist checks the directory and points you to the right floor. If you say "I'm here for Cooking", she says "no such company here" (that is a **404**). If you say "Finance" but the Finance office is empty today, she says "sorry, nobody is in" (that is a **503**). Where the analogy breaks: the receptionist reads the website name (the `Host:` header) and the path (`/api/...`) of each web request, not a spoken name, and she can also do the locks for you (TLS, below).

#### The two halves
- An **Ingress** is only a rulebook: "host `blue.lab.test`, any path, send to Service `blue` on port 80". On its own it does nothing.
- An **Ingress controller** is the program that reads the rulebook and acts on it. On K3s it is **Traefik**, running in `kube-system`. Without a controller, an Ingress object just sits there.

An `IngressClass` tells Kubernetes which controller owns which Ingress. Your Ingress names it with `ingressClassName: traefik`.

#### Matching rules
| Field | What it does |
|---|---|
| `host` | Match the website name in the request. Leave it out to match any name |
| `path` + `pathType: Prefix` | Match whole path segments. `/api` matches `/api` and `/api/v1`, but not `/apiv2` |
| `pathType: Exact` | Match exactly that one path and nothing else |
| `backend.service` | The Service name and port to send matches to |

Important: the path is passed on to the app **unchanged**. A rule for `/blue` sends `/blue/...` to the backend, so the app must itself have something at `/blue/`. Ingress does not strip prefixes (some controllers can, with extra settings; that is outside this week).

#### TLS: who does the locking
HTTPS means traffic is encrypted. With Ingress, Traefik does the encrypting for browsers and talks plain HTTP to the pod behind it. That is called **TLS termination**. Traefik needs a certificate and its private key, which you hand over as a Kubernetes Secret of type `kubernetes.io/tls` in the same namespace as the Ingress. You then list the hostnames and the Secret under `spec.tls`. A real site gets its certificate from a certificate authority. Today you make your own (a **self-signed** certificate), which browsers warn about but which works for learning.

#### Reading the symptoms
```text Where did the request stop?
 no answer at all     -> the request never reached Traefik (DNS, firewall, ports)
 404 page not found   -> Traefik got it but no Ingress rule matched host + path
 503 no available server -> a rule matched but the Service has no ready pods
 502 bad gateway      -> endpoints exist but the pod did not answer properly
 your app's own page  -> everything worked (a 404 in the app's own style is the APP, not Traefik)
```
Traefik's 404 is a tiny plain-text body (`404 page not found`). An app's 404 usually has HTML in its own style. Learn to tell them apart.

#### An Ingress, line by line
```yaml ingress.yaml (annotated)
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: colours
spec:
  ingressClassName: traefik        # Traefik owns this Ingress
  tls:
    - hosts: [blue.lab.test]       # names this certificate covers
      secretName: blue-tls         # Secret holding tls.crt and tls.key, same namespace
  rules:
    - host: blue.lab.test          # match this website name
      http:
        paths:
          - path: /                # match everything under /
            pathType: Prefix
            backend:
              service:
                name: blue         # send to Service blue
                port:
                  number: 80
```

#### Words you just met
| Word | Meaning |
|---|---|
| Ingress controller | The proxy program that enforces Ingress rules (Traefik here) |
| IngressClass | Names a controller so Ingresses can pick one |
| TLS termination | The proxy decrypts HTTPS and speaks plain HTTP to the pod |
| Self-signed certificate | A certificate you made yourself, with no authority vouching for it |
| `Host` header | The website name inside every HTTP request, which the Ingress matches |

### Do
1. **Make two apps that you can tell apart.** Both are nginx, but you give each one its own page, including a page under a path. Save this script as `seed.sh` (you will re-run it if a pod restarts, because it writes into the container's temporary filesystem):
   ```bash seed.sh
   #!/bin/bash
   # write a distinct home page and a /<colour>/ page into each colour's nginx
   for c in blue green; do
     kubectl exec deploy/$c -- sh -c "echo 'I am $c' > /usr/share/nginx/html/index.html; \
       mkdir -p /usr/share/nginx/html/$c; echo 'I am $c (under /$c/)' > /usr/share/nginx/html/$c/index.html"
   done
   ```
   ```bash
   kubectl create deploy blue --image=nginx:stable
   kubectl create deploy green --image=nginx:stable
   kubectl expose deploy blue --port=80
   kubectl expose deploy green --port=80
   kubectl rollout status deploy/blue; kubectl rollout status deploy/green
   bash seed.sh
   kubectl get ingressclass
   ```
   You should see an IngressClass `traefik` with CONTROLLER `traefik.io/ingress-controller`. If `exec` says the pod is not found, wait until `rollout status` finishes and re-run.

2. **Generate an Ingress and read it before you apply it.** `kubectl create ingress` writes the YAML for you. `/*` at the end of a rule means `Prefix`. `$do` is the dry-run shortcut from week 2:
   ```bash
   kubectl create ingress colours --class=traefik \
     --rule="blue.lab.test/*=blue:80" \
     --rule="green.lab.test/*=green:80" \
     --rule="shop.lab.test/blue*=blue:80" \
     --rule="shop.lab.test/green*=green:80" $do > ingress.yaml
   cat ingress.yaml
   kubectl apply -f ingress.yaml
   kubectl get ingress
   ```
   `cat` shows one Ingress with three hosts (the two `shop.lab.test` rules are folded into one host with two paths). `get ingress` shows the node's IP under ADDRESS. Now test by pretending to be a browser with `-H "Host: ..."`:
   ```bash
   for h in blue green; do curl -s -H "Host: $h.lab.test" http://127.0.0.1/; done
   curl -s -H "Host: shop.lab.test" http://127.0.0.1/green/
   curl -s -H "Host: shop.lab.test" http://127.0.0.1/blue/
   ```
   You should see `I am blue`, `I am green`, `I am green (under /green/)` and `I am blue (under /blue/)`. Same door (port 80), different answers depending on host and path. If you get `404 page not found`, the host or path did not match a rule: compare it to `kubectl describe ingress colours`.

3. **Add TLS for `blue.lab.test`.** Make a certificate (valid 30 days) and put it in a Secret. The key and cert files are ignored by your `.gitignore`, but delete them anyway once the Secret exists:
   ```bash
   openssl req -x509 -nodes -newkey rsa:2048 -days 30 -subj "/CN=blue.lab.test" \
     -addext "subjectAltName=DNS:blue.lab.test" -keyout tls.key -out tls.crt
   kubectl create secret tls blue-tls --cert=tls.crt --key=tls.key
   rm tls.key tls.crt
   kubectl get secret blue-tls
   ```
   You should see TYPE `kubernetes.io/tls` and DATA `2`. Now edit `ingress.yaml` and add the `tls` block from the annotated example, at the same indentation as `rules:` (under `spec:`), then apply and test:
   ```bash
   kubectl apply -f ingress.yaml
   curl -sk --resolve blue.lab.test:443:127.0.0.1 https://blue.lab.test/
   curl -vk --resolve blue.lab.test:443:127.0.0.1 https://blue.lab.test/ 2>&1 | grep -E 'subject:|issuer:'
   ```
   `--resolve` says "pretend this name lives at 127.0.0.1". `-k` means "accept the certificate even though no authority signed it". You should see `I am blue` and `subject: CN=blue.lab.test`, `issuer: CN=blue.lab.test` (the same, because you signed it yourself). If you see Traefik's own default certificate instead (`TRAEFIK DEFAULT CERT`), the Secret name is wrong or in the wrong namespace.

4. **Break it on purpose, twice.**
   ```bash
   curl -si -H "Host: nope.lab.test" http://127.0.0.1/ | head -n 8
   kubectl scale deploy green --replicas=0
   curl -si -H "Host: green.lab.test" http://127.0.0.1/ | head -n 8
   ```
   The first returns `HTTP/1.1 404 Not Found` with the body `404 page not found`: no rule matches the name `nope.lab.test`. The second returns `503 Service Unavailable` with `no available server`: the rule matched, the Service exists, but it has no endpoints. Confirm that the endpoint list is empty:
   ```bash
   kubectl get endpointslices -l kubernetes.io/service-name=green
   ```
   Restore it and re-seed, since new pods have a fresh filesystem:
   ```bash
   kubectl scale deploy green --replicas=1 && kubectl rollout status deploy/green && bash seed.sh
   ```
   Write both symptoms and their causes in `notes/week-05.md`.

5. **Use a browser.** On the computer where you run the browser, add the names to its hosts file, as you did in week 1. On Linux or Mac open it with `nano` as root; on Windows open Notepad as administrator on `C:\Windows\System32\drivers\etc\hosts`:
   ```bash
   sudo nano /etc/hosts
   ```
   Add one line with your server's IP:
   ```text hosts file line
   192.168.1.50   blue.lab.test green.lab.test shop.lab.test
   ```
   Open `http://green.lab.test` and `https://blue.lab.test` (accept the certificate warning for blue). If the browser cannot connect but `curl` on the server works, the problem is that hosts line or the firewall (ports 80 and 443 were opened in week 1).

6. **Commit.** The Secret stays out of git because it was never saved to a file:
   ```bash
   cd ~/k8s-lab && git add phase-02-cka-core notes && git commit -m "feat(week-05): host, path and TLS ingress"
   ```

### Check yourself
:::details Does `/api` with `pathType: Prefix` match `/apiv2`?
No. Prefix matches whole path segments, split on `/`. `/api` matches `/api` and `/api/anything` but not `/apiv2`.
:::

:::details An Ingress returns 503. Which object do you check first?
The Service it points to, and specifically its endpoints:

```bash
kubectl get endpointslices -l kubernetes.io/service-name=<name>
```

A 503 means the rule matched but there is no ready pod behind the Service.
:::

:::details What has to be true of the TLS Secret for the Ingress to use it?
It must be of type `kubernetes.io/tls` (holding `tls.crt` and `tls.key`), be in the same namespace as the Ingress, and be named in `spec.tls[].secretName`, with the certificate covering the hostname.
:::

Docs: ing ingctl k3snet

Extra reading (optional): [Networking Services | K3s](https://docs.k3s.io/networking/networking-services), the Traefik section, about 5 minutes on how K3s ships and configures the ingress controller you are using.

## Day 4: The Gateway API
Goal: Install a Gateway API implementation on K3s, and route traffic with a Gateway and HTTPRoutes, including a weighted split.

:::note
**Outside reading needed today: one quick lookup on a website.** Step 1 installs Envoy Gateway and needs its current release number. Open the Envoy Gateway releases page (search for "envoy gateway releases", the GitHub page `envoyproxy/gateway`), copy the newest stable version such as `v1.x.y`, and use it in step 1. Everything else is on this page.
:::

### Learn (25 min)

#### The problem with Ingress
Ingress has two weaknesses. First, it is one object that mixes everything: who runs the door, which names and ports it serves, and where each path goes. In a company those jobs belong to different people. Second, it can only say simple things (host and path). Anything fancier, such as "send 10% of traffic to the new version" or "match this header", has to be done with annotations, which are free-text notes that differ for every controller, so your YAML is not portable.

#### The analogy: a building with an owner, a manager and tenants
- The **owner** decides what kind of entry system the building uses. That is the **GatewayClass**: "this building uses Envoy doors".
- The **building manager** installs an actual door with an address and opening hours: this port, these names. That is the **Gateway**.
- Each **tenant** says "visitors for my company go to my office". That is an **HTTPRoute**: rules that attach to a Gateway and send traffic on to Services.

Each role owns one object, so a platform team can run Gateways while app teams only edit their own HTTPRoutes. Where the analogy breaks: tenants cannot attach to just any door. The Gateway's `allowedRoutes` says which namespaces may use it, so the manager keeps control.

```text How the objects connect
 GatewayClass "eg"  (names the controller program)
        ^
        | gatewayClassName
 Gateway "lab-gw"   (listener: HTTP on port 8080)
        ^
        | parentRefs
 HTTPRoute "colours" (host gw.lab.test, rules)  ---> Service blue / Service green
```

#### What HTTPRoute can do without annotations
Match on path, headers, query parameters and HTTP method. Split traffic by `weight`. Rewrite paths and add or remove headers (filters). All of it is standard, so the same YAML works on any compliant controller. Istio in phase 5 uses the very same `HTTPRoute` type, so today's practice carries straight over. Gateway API is also part of the current CKA curriculum.

When several rules could match, the **most specific wins, not the first in the file**: an exact path beats a longer prefix, which beats a shorter prefix; after that, more header matches win.

#### Are these built in?
No. Gateway API objects are **CRDs** (custom resource definitions: extra object types added to the API). You install the CRDs, and you install a controller that acts on them. Today you use **Envoy Gateway**, because it installs cleanly with Helm next to Traefik. Its Gateway gets port 8080, so it does not clash with Traefik on 80 and 443 on the same node.

#### How you know it worked: conditions
Gateway API objects report health in `status.conditions`. `Accepted` means the controller understood the object. `Programmed` means the proxy is configured. `ResolvedRefs` means every Service it points to was found. When something fails, `kubectl describe` shows the condition's message, and that is your first stop.

#### Annotated manifests
```yaml gateway.yaml (annotated)
apiVersion: gateway.networking.k8s.io/v1
kind: GatewayClass
metadata:
  name: eg
spec:
  controllerName: gateway.envoyproxy.io/gatewayclass-controller   # which program owns this class
---
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: lab-gw
  namespace: net
spec:
  gatewayClassName: eg        # use the class above
  listeners:
    - name: http
      protocol: HTTP
      port: 8080              # the door's port
      allowedRoutes:
        namespaces:
          from: Same          # only HTTPRoutes in namespace net may attach
```
```yaml routes.yaml (first rule, annotated)
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: colours
  namespace: net
spec:
  parentRefs:
    - name: lab-gw            # attach to this Gateway
  hostnames: ["gw.lab.test"]  # only for this website name
  rules:
    - matches:
        - path: {type: PathPrefix, value: /blue}
      backendRefs:
        - {name: blue, port: 80}      # send to Service blue, port 80
```

#### Words you just met
| Word | Meaning |
|---|---|
| CRD | A custom resource definition: an extra object type added to the API |
| GatewayClass | Names the controller that implements Gateways |
| Gateway | A listener: port, protocol and which routes may attach |
| HTTPRoute | Rules mapping requests to backend Services |
| `parentRefs` | The route's link to a Gateway |
| `weight` | A share of traffic for a backend (8 and 2 means 80% and 20%) |

### Do
1. **Install Envoy Gateway.** First see whether any Gateway API CRDs already exist, then install with Helm, using the version you looked up:
   ```bash
   kubectl get crd | grep gateway.networking.k8s.io
   EG=v1.x.y      # REPLACE with the current Envoy Gateway release you looked up
   helm install eg oci://docker.io/envoyproxy/gateway-helm --version $EG \
     -n envoy-gateway-system --create-namespace
   kubectl -n envoy-gateway-system wait deploy/envoy-gateway --for=condition=Available --timeout=5m
   ```
   You should see no CRDs listed at first on a fresh K3s (K3s does not ship them), a Helm `STATUS: deployed` message, and then `deployment.apps/envoy-gateway condition met`. Afterwards the same `kubectl get crd` check lists objects such as `gateways`, `gatewayclasses` and `httproutes`. If Helm cannot pull the chart, check the host's internet access and the version string. If another set of CRDs was already installed, check Envoy Gateway's install notes for the Gateway API version it supports.

2. **Make sure the colour apps are alive.** Day 3 created `blue` and `green` in `net`. Check them and re-seed their pages if pods were replaced:
   ```bash
   kubectl get deploy blue green && bash seed.sh
   ```

3. **Create the GatewayClass and Gateway.** Save the first YAML above as `gateway.yaml` (both objects) and apply it:
   ```bash
   kubectl apply -f gateway.yaml
   kubectl get gatewayclass,gateway
   kubectl -n envoy-gateway-system get svc
   ```
   Give it up to a minute. You should see something like:
   ```text Expected output, roughly
   NAME                                  CONTROLLER                                      ACCEPTED
   gatewayclass.gateway.networking.k8s.io/eg   gateway.envoyproxy.io/gatewayclass-controller   True

   NAME                                   CLASS   ADDRESS        PROGRAMMED
   gateway.gateway.networking.k8s.io/lab-gw   eg      192.168.1.50   True
   ```
   Envoy Gateway also created a proxy Deployment and a LoadBalancer Service for your Gateway in `envoy-gateway-system` (named something like `envoy-net-lab-gw-xxxxxxxx`) with port 8080. K3s's ServiceLB gives it the node's address. If PROGRAMMED stays `False` or `Unknown`, describe the Gateway and read the condition message:
   ```bash
   kubectl describe gateway lab-gw
   ```
   Open the port if you will test from another computer (temporary, gone after a reload):
   ```bash
   sudo firewall-cmd --add-port=8080/tcp
   ```

4. **Write the HTTPRoute.** Write `routes.yaml` yourself, using the annotated first rule as a model: host `gw.lab.test`; `/blue` goes to `blue`, `/green` goes to `green`, and everything else is split 80% blue and 20% green. The reference is at the end of the day. Apply and test (use your host's IP if `127.0.0.1` fails):
   ```bash
   kubectl apply -f routes.yaml
   kubectl get httproute
   curl -s -H 'Host: gw.lab.test' http://127.0.0.1:8080/blue/
   for i in $(seq 20); do curl -s -H 'Host: gw.lab.test' http://127.0.0.1:8080/; done | sort | uniq -c
   ```
   You should see `I am blue (under /blue/)`, and then a count like:
   ```text Expected output, roughly
        16 I am blue
         4 I am green
   ```
   The split is random, so 15 to 17 against 3 to 5 is normal. If you get `404`, the Host header or the route's `hostnames` do not match; if the connection is refused, the Gateway is not programmed yet.

5. **Add a header match.** Add a first rule that sends any request carrying the header `x-canary: yes` to `green`. Apply and test:
   ```bash
   curl -s -H 'Host: gw.lab.test' -H 'x-canary: yes' http://127.0.0.1:8080/
   ```
   You should always get `I am green`. (A canary is a small test slice of users; a header lets a tester opt in.) Remember the precedence rule: a request to `/blue/` with the canary header still goes to blue, because the longer path match is more specific than a header-only match.

6. **Break it on purpose.** Change one backend's port to 81 in `routes.yaml` and apply:
   ```bash
   kubectl apply -f routes.yaml
   kubectl describe httproute colours | sed -n '/Conditions/,/Events/p'
   ```
   You should find the `ResolvedRefs` condition now `False` with a message roughly like "Service net/blue and port 81 not found" (the exact wording depends on the Envoy Gateway version). Requests to that backend return an error (often a 500). This teaches the first place to look: the route's conditions. Fix the port back to 80 and apply.

7. **Compare with Ingress.** In `notes/week-05.md` write three lines on what HTTPRoute did today without annotations that Ingress cannot (weights, header match, separate roles).

8. **Commit.**
   ```bash
   cd ~/k8s-lab && git add phase-02-cka-core notes && git commit -m "feat(week-05): gateway api with envoy gateway"
   ```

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
:::details Which Gateway API object would a platform team own, and which would an app team own?
The platform team owns the GatewayClass (and usually the Gateway, the actual listener). App teams own HTTPRoutes, which attach to a Gateway and send traffic to their own Services.
:::

:::details How does an HTTPRoute choose which Gateway it attaches to?
Through `parentRefs`, which names the Gateway. The Gateway's `allowedRoutes` must also permit the route's namespace.
:::

:::details Where do you look when a route is accepted but traffic still fails?
Describe the route and read the `ResolvedRefs` condition (are the backends found):

```bash
kubectl describe httproute <name>
```

Then check the Gateway's `Programmed` condition, then the endpoints of the Services, then the Envoy proxy pod in `envoy-gateway-system`.
:::

Docs: gw gwapi gwhttp envoygw

Extra reading (optional): [Getting started with Gateway API](https://gateway-api.sigs.k8s.io/guides/), about 20 minutes, the project's own guide to the CRDs and controller steps.

## Day 5: NetworkPolicy
Goal: Deny all traffic in a namespace, open exactly one path, and prove both with throwaway pods.

:::note
**Outside reading needed today: none.** Everything is on this page. The official NetworkPolicy walk-through at the bottom is an optional extra.
:::

### Learn (25 min)

#### The problem
So far every pod can talk to every other pod, in every namespace. That is convenient, and dangerous. If someone breaks into your web pod, they can now try to talk to your database, your admin tools, everything. You want to say "the database accepts connections only from the web pods, on one port, and from nobody else".

#### The analogy: a visitor list on each office door
Picture an office building where every door is unlocked. Nobody has to write anything for visitors to walk in anywhere. Now the security desk starts adding visitor lists to doors. The moment a door has **any** list, only the people named on a list may enter; everyone else is turned away. A list never says "ban this person". It only says "let these people in". If two lists cover the same door, the door admits everyone named on either list.

That is a **NetworkPolicy**. Where the analogy breaks: Kubernetes only stores the lists. The actual guarding is done by the network plugin. On K3s that is an embedded controller (built on kube-router), so policies work out of the box. On a cluster whose network plugin does not enforce policies, the objects are accepted and do nothing at all, which is a nasty surprise.

#### How the rules work
```text The rules in order
 1. A pod with NO policy selecting it accepts and sends everything.
 2. A policy picks pods with podSelector. A policy with policyTypes: [Ingress]
    makes the picked pods "closed" for incoming traffic: nothing gets in
    except what some policy allows.
 3. Likewise policyTypes: [Egress] closes outgoing traffic.
 4. Policies only ADD allowances. No policy can deny something another allowed.
```
- `podSelector: {}` (empty braces) means **every pod in the namespace**. So a policy with `podSelector: {}`, `policyTypes: [Ingress]` and no `ingress:` rules closes every pod's front door. This is the standard "default deny".
- **Ingress** means traffic coming **in** to the selected pods. **Egress** is traffic going **out** from them. Each direction is controlled separately.
- A traffic path needs both ends to agree. If the sender has an egress policy and the receiver has an ingress policy, both must allow it.
- **Blocking egress blocks DNS too**, since a lookup is traffic from your pod to the CoreDNS pods. Every egress deny needs an allow to `kube-dns` on UDP and TCP port 53.

#### The classic trap: one dash, AND versus OR
In a rule, `from:` is a list of "peers". Each dash starts a new peer, and peers are ORed. Two selectors inside the *same* peer are ANDed.
```yaml AND: one peer with two selectors
ingress:
  - from:
      - namespaceSelector: {matchLabels: {team: frontend}}
        podSelector: {matchLabels: {role: client}}
        # pods labelled role=client, in namespaces labelled team=frontend
```
```yaml OR: two peers (one extra dash)
ingress:
  - from:
      - namespaceSelector: {matchLabels: {team: frontend}}   # ANY pod in those namespaces
      - podSelector: {matchLabels: {role: client}}           # OR role=client pods in THIS namespace
```
Same words, very different meaning. The second form is far more open.

#### A policy, line by line
```yaml web-to-db.yaml (annotated)
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: web-to-db
  namespace: shop
spec:
  podSelector:                 # WHO is protected: pods labelled app=db
    matchLabels: {app: db}
  policyTypes: [Ingress]       # we are controlling incoming traffic
  ingress:
    - from:
        - podSelector:         # WHO may call: pods labelled app=web (same namespace)
            matchLabels: {app: web}
      ports:
        - {protocol: TCP, port: 80}   # and only on this port
```
The `port` here is the port on the **destination pod** (the container port), not a Service port, because the filtering happens after the Service address has been swapped for a pod address.

#### Words you just met
| Word | Meaning |
|---|---|
| NetworkPolicy | An allow-list for traffic to or from selected pods |
| Ingress / Egress (here) | Traffic into / out of the selected pods |
| Default deny | A policy that selects everything and allows nothing |
| Peer | One item in a `from` or `to` list |
| `namespaceSelector` | Picks namespaces by their labels |

### Do
1. **Build a small shop.** Three pods in a `shop` namespace: a web server, a database stand-in, and a stranger. `-l` sets labels and `--expose` also creates a Service with the pod's name:
   ```bash
   kubectl create ns shop
   kubectl -n shop run web --image=nginx:stable -l app=web --expose --port=80
   kubectl -n shop run db --image=nginx:stable -l app=db --expose --port=80
   kubectl -n shop run other --image=busybox:stable -l app=other -- sleep 3600
   kubectl -n shop get pods --show-labels
   kubectl -n shop exec other -- wget -q -T 2 -O /dev/null http://db && echo open || echo blocked
   ```
   You should see the three pods Running and then `open`: with no policies, everything is allowed. (`wget -q -T 2 -O /dev/null` means "quiet, give up after 2 seconds, throw away the page"; the exit status is what we read.) If you see `blocked` now, wait for the pods to be Ready and try again.

2. **Close everything.** Write `deny.yaml`: a policy `default-deny-ingress` in `shop` with `podSelector: {}` and `policyTypes: [Ingress]`, no rules. Apply it and test again:
   ```bash
   kubectl apply -f deny.yaml
   sleep 3
   kubectl -n shop exec other -- wget -q -T 2 -O /dev/null http://db && echo open || echo blocked
   ```
   You should see `wget: download timed out` and `blocked`. A timeout (rather than "refused") is the signature of a NetworkPolicy drop: packets are silently discarded. If you still see `open`, wait a few seconds for the controller to apply the policy and retry.

3. **Open one path.** Write `web-to-db.yaml` using the annotated policy above. Test with a pod wearing the `app=web` label and one without:
   ```bash
   kubectl apply -f web-to-db.yaml
   sleep 3
   kubectl -n shop run t1 --rm -it --image=busybox:stable -l app=web --restart=Never -- wget -q -T 2 -O /dev/null http://db && echo open || echo blocked
   kubectl -n shop exec other -- wget -q -T 2 -O /dev/null http://db && echo open || echo blocked
   ```
   You should see `open` for the labelled throwaway pod and `blocked` for `other`. The pod called `t1` is deleted by `--rm` when it ends. This is the heart of NetworkPolicy: closed by default, then one named exception.

4. **Allow a specific client from another namespace.** Make a namespace labelled `team=frontend`, and write `frontend-to-web.yaml` letting pods labelled `role=client` in namespaces labelled `team=frontend` reach pods `app=web` on TCP 80. Use the AND form from the Learn section:
   ```bash
   kubectl create ns fe && kubectl label ns fe team=frontend
   kubectl apply -f frontend-to-web.yaml
   sleep 3
   kubectl -n fe run c1 --rm -it --image=busybox:stable -l role=client --restart=Never -- wget -q -T 2 -O /dev/null http://web.shop && echo open || echo blocked
   kubectl -n fe run c2 --rm -it --image=busybox:stable --restart=Never -- wget -q -T 2 -O /dev/null http://web.shop && echo open || echo blocked
   ```
   The first (labelled `role=client`) should be `open`; the second (no label) `blocked`. Both are in the right namespace; only one matches the pod selector as well. The reference YAML is at the end of the day.

5. **Close egress and watch DNS die.** The throwaway pod for this must carry the label `app=db`, because the policy selects that label.
   ```bash
   kubectl -n shop run dbc --image=busybox:stable -l app=db -- sleep 3600
   ```
   Write `db-egress-deny.yaml`: podSelector `app=db`, `policyTypes: [Egress]`, no `egress` rules. Apply it, then test:
   ```bash
   kubectl apply -f db-egress-deny.yaml; sleep 3
   kubectl -n shop exec dbc -- nslookup kubernetes.io
   ```
   You should see a timeout or `can't resolve`: the pod cannot even ask DNS, because DNS is outgoing traffic. Now apply the second policy from the reference solution, `db-egress-dns-only.yaml`, which allows only port 53 to the CoreDNS pods, and test both:
   ```bash
   kubectl apply -f db-egress-dns-only.yaml; sleep 3
   kubectl -n shop exec dbc -- nslookup kubernetes.io
   kubectl -n shop exec dbc -- wget -q -T 3 -O /dev/null http://kubernetes.io && echo out || echo egress-blocked
   ```
   The lookup works again (an answer with addresses), but the fetch prints `egress-blocked`: the pod can resolve names yet cannot connect anywhere. Note the policy selects the CoreDNS pods by namespace label and by their `k8s-app: kube-dns` label, in the same peer (AND).

6. **Break it on purpose: the dash.** In `frontend-to-web.yaml`, put a dash before `podSelector` so the two selectors become two peers (OR). Apply and repeat the two tests from step 4:
   ```bash
   kubectl apply -f frontend-to-web.yaml; sleep 3
   kubectl -n fe run c2 --rm -it --image=busybox:stable --restart=Never -- wget -q -T 2 -O /dev/null http://web.shop && echo open || echo blocked
   ```
   The unlabelled `c2` pod is now `open`: any pod in a `team=frontend` namespace may reach `web`. One character widened the door. Put the dash back, re-apply, and confirm `c2` is `blocked` again. Note it in `notes/mistakes.md` as the AND/OR trap.

7. **Commit.**
   ```bash
   cd ~/k8s-lab && git add phase-02-cka-core notes && git commit -m "feat(week-05): default deny and one open path"
   ```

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
          podSelector:
            matchLabels: {role: client}
      ports:
        - {protocol: TCP, port: 80}
```
```yaml db-egress-deny.yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: db-egress-deny
  namespace: shop
spec:
  podSelector:
    matchLabels: {app: db}
  policyTypes: [Egress]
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
:::details A namespace has no NetworkPolicies. What traffic is allowed?
All of it, in and out, between any pods. Pods are open until some policy selects them.
:::

:::details In a `from` list, what is the difference between one item with both selectors and two items with one each?
One item with both is AND: the pod must match the pod selector and live in a namespace matching the namespace selector. Two items is OR: either a pod in a matching namespace, or a matching pod in the policy's own namespace. One dash decides which.
:::

:::details You added default-deny-egress and the app broke instantly. What did you forget?
DNS. Name lookups are outgoing traffic to the CoreDNS pods, so you need an egress allow to `kube-dns` on UDP and TCP port 53 (and then allow whatever else the app needs).
:::

Docs: np npdecl

Extra reading (optional): [Declare Network Policy](https://kubernetes.io/docs/tasks/administer-cluster/declare-network-policy/), about 20 minutes, a small allow-by-label example to compare with your own policies.

## Day 6 (weekend): Trace a request end to end, then timed drills
Goal: Follow one request from a hostname to a container through every layer, fix a broken chain, and do networking tasks against the clock. Allow about 3 hours.

:::note
**Outside reading needed today: none.** For the timed drills, open kubernetes.io/docs in a browser tab as you would in the exam, but the worked answers are on this page.
:::

### Learn (15 min)

#### The problem
This week you met five layers that all have to work for one web page to load: DNS, Ingress, Service, pods and NetworkPolicy. When a page fails, "it's broken" tells you nothing. The skill that separates a confident operator from a guesser is **finding which layer broke, fast**.

#### The analogy: a parcel's journey
A parcel goes from sender to depot to sorting centre to delivery van to your front door. If it does not arrive, you do not shout at the whole postal system. You ask the tracking page: last scan at the depot, never reached the sorting centre. The fault is between those two. You do the same: test each stop on the route, starting from the end nearest the pod, and the first stop that fails is where the problem is. Where the analogy breaks: a parcel only travels one way, but a web request also has a reply that must come back, and a firewall rule (NetworkPolicy) can silently eat either direction.

#### The route on lab-k3s
```text One request, every hop (with the test for each)
 browser/curl: chain.lab.test
   1. Name -> IP:  /etc/hosts or DNS gives the server's address
        test:  getent hosts chain.lab.test
   2. Node port 80: ServiceLB hands it to Traefik
        test:  curl -si -H 'Host: chain.lab.test' http://127.0.0.1/
   3. Traefik: matches an Ingress rule (host + path), picks an endpoint
        test:  kubectl -n chain describe ingress app
   4. Service: its selector gives the list of ready pods (EndpointSlice)
        test:  kubectl -n chain get endpointslices
   5. NetworkPolicy: may Traefik's pod talk to the app pod?
        test:  kubectl -n chain get netpol; test from a throwaway pod
   6. Pod: the container listens on its port
        test:  kubectl -n chain exec deploy/app -- wget -qO- localhost:8080/hostname
   (the pod IP travels over the CNI; K3s uses Flannel, which you never touch directly)
```
**Test from the inside out.** Start at hop 6 (does the app work at all?), then hop 4 (does the Service see it?), then 2 and 3. Whichever hop first fails is the culprit. Traefik's status code is itself a clue:

| What you see | Which hop |
|---|---|
| Connection hangs or refused at port 80 | 1 or 2 (name, firewall, Traefik not running) |
| `404 page not found` | 3: no Ingress rule matched the host or path |
| `503 no available server` | 4: the Service has no ready endpoints |
| `502 Bad Gateway` | 4 or 6: endpoints exist but nothing answers on that port |
| `504 Gateway Timeout`, slow | 5: packets silently dropped (NetworkPolicy) |
| The app's own page | everything worked |

Timeouts are the signature of NetworkPolicy. "Connection refused" is quick and means nothing is listening. Learn to feel the difference.

#### Tips for the timed drills
- Storage and NetworkPolicy have no `kubectl create` shortcut for some parts, so speed comes from knowing which docs page has the example to copy (NetworkPolicy page, Services page, Gateway API HTTPRoute page).
- Always verify with a test, not with `kubectl get`. "The Service exists" proves nothing; "a throwaway pod got an answer" proves it.

### Do
1. **Build a chain to break.** Create a namespace `chain` and put four things in it: a Deployment `app` (agnhost on 8080, 2 replicas, with a TCP readiness probe on 8080), a Service `app` (port 80 to 8080), an Ingress for `chain.lab.test` using the `traefik` class, and a NetworkPolicy that allows ingress to the `app` pods only from the Traefik pods in `kube-system` on port 8080. Write them yourself first (everything is a pattern from this week); the reference files are at the end. Then check it works:
   ```bash
   kubectl create ns chain
   kubectl apply -n chain -f chain.yaml
   curl -s -H 'Host: chain.lab.test' http://127.0.0.1/hostname; echo
   ```
   You should see a pod name like `app-7c9d8f5b6-xk2lp`. If you get a timeout, the NetworkPolicy is probably wrong: check the Traefik pod labels in step 2.

2. **Trace each hop and note the command you used.**
   ```bash
   kubectl -n chain get pods -o wide
   kubectl -n chain exec deploy/app -- wget -qO- localhost:8080/hostname
   kubectl -n chain get endpointslices
   kubectl -n kube-system get pods -l app.kubernetes.io/name=traefik -o wide
   kubectl -n chain get netpol
   kubectl -n chain describe ingress app
   ```
   You should see: two app pods `1/1 Running`; a hostname from inside the pod; an EndpointSlice with two addresses on port 8080; one Traefik pod, `Running`; the policy `allow-traefik`; and an Ingress whose rules list `chain.lab.test` mapped to `app:80` with the two pod IPs as backends. If the Traefik label query returns nothing, list the labels and use whichever one it really has (K3s may change it between versions):
   ```bash
   kubectl -n kube-system get pods --show-labels | grep traefik
   ```

3. **Break it, one thing at a time, and find it with the method.** Do each break, run the test from outside, work inside-out until you find the hop, fix it, then break the next. Write down the symptom, the hop, the command that proved it and how long it took:
   - change the Service `targetPort` to `9090`
   - change the Ingress host to `chian.lab.test`
   - change the readiness probe port to `9999` (edit the Deployment, then watch the pods; commands below)
   - change the policy's namespace label from `kube-system` to `kube-sysem`
   - change one pod's `app` label (commands below; the Deployment will quickly create a replacement, so the lesson is what the Service sees in between)

   The commands for those two breaks:
   ```bash
   kubectl -n chain edit deploy app
   kubectl -n chain get pods -w
   kubectl -n chain label pod <name> app=nope --overwrite
   ```

   You should see these symptoms (roughly): a `404 page not found` for the wrong host; a hang then a `504` for the policy; and one pod dropping out of the endpoints for the changed label (then delete that relabelled pod: the Deployment no longer owns it). The wrong `targetPort` would give a quick `502` with no policy in the way, but your policy only opens 8080, so traffic to 9090 is dropped and you get the hang and `504` instead: two different faults, one symptom. The failing probe shows nothing from outside at first: as on Day 1, the rollout keeps the old pods serving while the one new pod sits at `0/1`. You would only get a `503` if every pod failed its probe. If your symptom differs, say why in your notes: that difference is the learning.

   For a harder round, ask someone else to break one thing without telling you which. If nobody is around, make a small script that picks one at random and run it with your eyes closed to the answer.

4. **Timed drills.** Docs only, with a timer, in one fresh namespace that you create and make your default first (the tasks build on each other). Use the format `Task (N min): ...`. Write your answer first, then compare with the worked answers at the end:
   - Task 1 (3 min): Create a Deployment `api` (`nginx:stable`) and expose it as a NodePort on 30090.
   - Task 2 (4 min): Create an Ingress for `api.lab.test`, path `/v1`, to Service `api` port 80, using the `traefik` class.
   - Task 3 (8 min): Create a Gateway and an HTTPRoute that sends 90% to `api` and 10% to `api-next`. (Create `api-next` too.)
   - Task 4 (6 min): In the namespace, deny all ingress except to pods labelled `role=public` on port 80.
   - Task 5 (2 min): From a pod, find the full DNS name of the Service `api` and the IP it resolves to.

5. **Write drills into the repo.** Put the tasks in `drills/networking/` (one file each) and your solutions in `drills/solutions/networking/`. Add a break/fix scenario for next week: `drills/breakfix/03-ingress-503.md` (a Service that exists but whose Ingress returns 503, and what the fixer should find). Fix last week's break/fix scenario from memory first: run the `Setup` lines in `drills/breakfix/02-pending.md`, start the timer, and make sure no drill taint is left on the node when you finish.

6. **Clean up.** End the week with the lab in a known state: leftover pods hold CPU requests, and leftover NetworkPolicies, Ingress rules and LoadBalancer ports change what later labs see. Delete the namespaces only this week used:
   ```bash
   kubectl delete ns other shop fe chain drills --ignore-not-found
   kubectl get ns
   ```
   If the list still shows the namespace you made for the timed drills, delete it too (`kubectl delete ns <name>`). `shop` and `other` go even though the names come back: weeks 13 and 14 create them afresh on lab-k3s, and week 5's default-deny policy in `shop` would block week 13's Ingress. Then trim `net` down to what later weeks use, and point your context back at `default`:
   ```bash
   kubectl -n net delete deploy echo --ignore-not-found
   kubectl -n net delete svc echo echo-np echo-hl echo-lb --ignore-not-found
   kubectl -n net delete ingress colours --ignore-not-found
   kubectl -n net delete httproute colours --ignore-not-found
   kubectl -n net delete secret blue-tls --ignore-not-found
   kubectl config set-context --current --namespace=default
   kubectl -n net get deploy,svc,gateway
   ```
   You should see only `blue`, `green` and the Gateway `lab-gw`. They stay, with Envoy Gateway in `envoy-gateway-system`: week 13 (task C5) routes to `blue` and `green` through `lab-gw`, and week 14 keeps `net` for its networking round. `echo-lb` goes because its ServiceLB pod holds port 8081 on the host, which week 14's practice Gateway needs.

7. **Write `notes/week-05.md`, commit, push and merge.** Put your hop-by-hop commands and the symptom table in the notes in your own words, then:
   ```bash
   cd ~/k8s-lab
   git add . && git commit -m "drill: networking tasks and request trace" && git push -u origin phase-02/week-05-networking
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```
   `gh` is GitHub's command-line tool. If it says "command not found" or asks you to log in, either install it and log in, following its prompts:
   ```bash
   sudo dnf install -y gh
   gh auth login
   ```
   or make the pull request in the GitHub website, merge it there, then run:
   ```bash
   git switch main && git pull
   ```

:::details Reference chain.yaml (write yours first)
```yaml chain.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: app
spec:
  replicas: 2
  selector:
    matchLabels: {app: app}
  template:
    metadata:
      labels: {app: app}
    spec:
      containers:
        - name: agnhost
          image: registry.k8s.io/e2e-test-images/agnhost:2.53
          args: ["netexec", "--http-port=8080"]
          ports: [{name: http, containerPort: 8080}]
          readinessProbe:
            tcpSocket: {port: 8080}
---
apiVersion: v1
kind: Service
metadata:
  name: app
spec:
  selector: {app: app}
  ports:
    - port: 80
      targetPort: http
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: app
spec:
  ingressClassName: traefik
  rules:
    - host: chain.lab.test
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: app
                port:
                  number: 80
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-traefik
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
The policy's port is 8080 because policies match the pod's own port, not the Service's port 80.
:::

:::details Worked answers for the timed drills
```bash
# Task 1: NodePort on 30090 (create service nodeport has a --node-port flag)
k create deploy api --image=nginx:stable
k create service nodeport api --tcp=80:80 --node-port=30090
curl -s http://127.0.0.1:30090 | head -n 3        # verify

# Task 2
k create ingress api --class=traefik --rule="api.lab.test/v1*=api:80"
curl -si -H 'Host: api.lab.test' http://127.0.0.1/v1/ | head -n 1
# nginx has no /v1/ page, so a 404 in nginx's HTML style still proves the route reached it

# Task 5
k run t --rm -it --image=busybox:stable --restart=Never -- nslookup api
# Name: api.<namespace>.svc.cluster.local   Address: <the ClusterIP>
```
The `create service nodeport` shortcut works in task 1 because the Service is named `api`, so its selector `app=api` matches the Deployment. If the Service had to have another name, generate it from the Deployment instead, add the `nodePort` field, and apply it:
```bash
k expose deploy api --name=X --type=NodePort --port=80 $do > np.yaml
```
```yaml task 3 (gateway and route; the Gateway class eg exists from Day 4)
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata: {name: drill-gw}
spec:
  gatewayClassName: eg
  listeners:
    - {name: http, protocol: HTTP, port: 8082}
---
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata: {name: split}
spec:
  parentRefs: [{name: drill-gw}]
  rules:
    - backendRefs:
        - {name: api, port: 80, weight: 90}
        - {name: api-next, port: 80, weight: 10}
```
```yaml task 4
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: default-deny-ingress}
spec:
  podSelector: {}
  policyTypes: [Ingress]
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: allow-public}
spec:
  podSelector: {matchLabels: {role: public}}
  policyTypes: [Ingress]
  ingress:
    - ports:
        - {protocol: TCP, port: 80}     # no "from" means from anywhere
```
In task 3 the Gateway lives in the same namespace as the route, so the default `allowedRoutes` (same namespace) is enough. A new Gateway on port 8082 (8081 is taken by the echo-lb Service from Day 1) gets its own proxy; allow a minute for it to be Programmed. In task 4, deny and allow are two policies: the first closes everything, the second reopens one thing. Check the Gateway shows PROGRAMMED `True` before you test:
```bash
k get gateway
```
:::

### Check yourself
:::details Name every component a request passes through between your browser and the container on lab-k3s.
Name resolution (hosts file or DNS), the node's port 80 via ServiceLB, Traefik (matching the Ingress rule), the Service and its endpoint list (kube-proxy rules), the network between pods (Flannel, filtered by any NetworkPolicy), and finally the pod's container.
:::

:::details Why does a NetworkPolicy port refer to 8080 when the Service port is 80?
Because by the time the packet reaches the pod, the Service address has already been swapped for a pod address and the Service port for the container port. Policies filter traffic to and from pods, so they use the pod's own port.
:::

:::details Which hop do you test first when an Ingress returns 503, and why?
The Service's endpoints (`kubectl get endpointslices`). A 503 from Traefik means the Ingress rule matched but there are no ready backends, so the problem is the selector, the readiness of the pods, or the pods not existing, all of which show in the endpoint list.
:::

Docs: dbgsvc svc ing np
