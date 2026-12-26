---
week: 25
phase: 6
title: VM networking
short: Networking
cluster: lab-k3s
branch: phase-06/week-25-vm-networking
summary: Reach a VM through the default pod network, expose its SSH and web ports with Services, and put a web app running in a VM behind an Ingress. Optionally add a secondary network with Multus and a bridge. Apply a NetworkPolicy to a VM.
lede: You treat rocky1 like any other workload on the network. You look at how masquerade connects the guest to the pod network, give it Services with stable names, publish a web app from inside the VM through Traefik, optionally attach it to the libvirt network with Multus, and lock it down with NetworkPolicy.
links: kvnet kvsvc kvnp multus
---
This week you take rocky1, the VM you built in weeks 23 and 24, and wire it into the network like any other workload. You will see how a VM gets onto the pod network, give it stable names with Services, publish a web page from inside it through Traefik, optionally give it a second network card on the libvirt network, and lock it down with NetworkPolicy. Everything uses rocky1 in namespace `vms`, with the standalone root and data disks from week 24.

The one idea that makes this week easy: **a running VM lives inside a pod** (the `virt-launcher` pod). Services, Ingress and NetworkPolicy never see "a VM". They see that pod, and they find it by its labels. KubeVirt copies the labels from the VM's `spec.template.metadata.labels` onto the pod, so that is where every label you want to select must go.

:::note
**Outside reading this week:** only **Day 4**, which is optional, needs another website: the K3s page on Multus, because the exact Helm settings for K3s's file paths change between K3s releases and you must copy the current ones. Every other day is self-contained.
:::

### What you'll have by Sunday
- Services `rocky1-ssh` and `rocky1-web` in `vms`, and an Ingress for `rocky1.lab.test` through Traefik.
- A web server inside rocky1 installed by cloud-init, so it comes back after a rebuild.
- NetworkPolicies in `apps/vms/netpol/` that allow only the traffic you intend.

### This week's git habit
- Work on the branch `phase-06/week-25-vm-networking`, created on Day 1.
- Every day ends with a commit, for example `feat: rocky1 services`.
- Save manifests under `apps/vms/` (and `clusters/lab-k3s/multus/` if you do Day 4). Never commit private keys or TLS keys.
- Day 6 ends with a push, a pull request and a merge to `main`.

## Day 1: The pod network and masquerade
Goal: Understand how a masquerade interface connects the guest to the cluster, and test traffic in and out of the VM.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The KubeVirt link at the bottom is extra.
:::

### Learn (25 min)

#### The problem: a VM expects a network card, Kubernetes hands out pod IPs
A real server has a network card plugged into a switch, and it gets an address on your LAN. Kubernetes doesn't have switches and cables. It has a **pod network**: every pod gets one IP address (on lab-k3s, something in `10.42.0.0/16`), and Flannel makes every pod IP reachable from every other pod.

rocky1's operating system knows nothing about pods. It boots, sees a virtual network card called `eth0`, and asks "who am I?" with DHCP, just as it would on a real LAN. KubeVirt has to answer that question and somehow connect the guest's network card to the one pod IP the launcher pod was given. The usual way is called **masquerade**.

#### The flat analogy
Think of the launcher pod as a flat with one front door and one street address (the pod IP). rocky1 is a lodger inside the flat.
- The lodger has an internal room number, `10.0.2.2`, which means nothing outside the flat.
- The flat has a little hallway router at `10.0.2.1` that the lodger treats as its gateway.
- When the lodger posts a letter, the hallway router crosses out "room 10.0.2.2" and writes the flat's street address as the sender. That is **NAT** (Network Address Translation), and "masquerade" is the Linux name for this kind of NAT.
- When a letter arrives at the street address, the router passes it through to the lodger's room.

To the rest of the street (the cluster), the lodger simply *is* the flat. Its address is the pod IP. Where the analogy breaks down: a real flat has one letterbox, but this router can forward every port, so the lodger can run SSH on 22 and a web server on 80 at the same time, and both are reached at the pod IP.

```text Masquerade, roughly
 other pod 10.42.0.15 ──► pod IP 10.42.0.37 (launcher pod's eth0)
                               │  DNAT: "send it to 10.0.2.2"
                               ▼
                          k6t-eth0 bridge 10.0.2.1  (inside the launcher pod)
                               │  tap device
                               ▼
                          guest eth0 10.0.2.2  ◄── rocky1's sshd, nginx
 replies and the guest's own outbound traffic go back the same way,
 rewritten (SNAT) so they leave with source 10.42.0.37
```

#### The mechanism, step by step
1. KubeVirt creates the launcher pod. The CNI (Flannel) gives the pod its normal IP.
2. Inside the pod's network namespace, KubeVirt makes a small bridge (usually named `k6t-eth0`) with address `10.0.2.1`, and a tap device that becomes the guest's network card.
3. KubeVirt runs a tiny DHCP server inside the pod. When the guest asks, it hands out `10.0.2.2/24`, gateway `10.0.2.1`, and the pod's DNS settings (the cluster DNS server and search domains), so the guest can resolve `*.svc.cluster.local` names.
4. KubeVirt writes NAT rules (nftables on current releases) in the pod's namespace: traffic arriving at the pod IP is redirected to `10.0.2.2`, and traffic leaving the guest is rewritten to come from the pod IP.

Because of step 4, **cluster DNS, Services and NetworkPolicy all treat the VM as a pod**. Nothing VM-specific is needed for them.

#### The `ports` list: a filter on the front door
A masquerade interface can carry an optional `ports` list. With no list, every port is forwarded into the guest. With a list, only those ports are forwarded and everything else stops at the pod. Today's break-it uses this.

#### Masquerade versus bridge on the pod network
There is another binding, `bridge`, which hands the guest the pod IP itself (no NAT). It sounds simpler, but the pod IP belongs to the launcher pod, and when a VM live-migrates (week 26) it moves to a new pod with a new IP. With masquerade the guest keeps `10.0.2.2` and only the outside address changes, so **masquerade supports live migration and bridge on the pod network does not** (by default). That is why masquerade is the default.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Pod network | The network where every pod gets one IP; Flannel on lab-k3s |
| Binding | How the guest's network card is connected to the pod: `masquerade` or `bridge` |
| NAT / masquerade | Rewriting addresses so many things hide behind one IP |
| DNAT / SNAT | Rewriting the destination (incoming) / the source (outgoing) address |
| Network namespace | A pod's private copy of the network stack: its own interfaces, routes and firewall rules |
| `k6t-eth0` | The bridge KubeVirt creates inside the launcher pod for the guest |

### Do
1. **Start the branch and compare the two views of rocky1's address.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-06/week-25-vm-networking
   kubectl -n vms get vmi rocky1 -o wide
   kubectl -n vms get pod -l vm.kubevirt.io/name=rocky1 -o wide
   ```
   You should see something like:
   ```text Expected output, roughly
   NAME     AGE   PHASE     IP           NODENAME   READY   LIVE-MIGRATABLE   PAUSED
   rocky1   2d    Running   10.42.0.37   rocky      True    True

   NAME                         READY   STATUS    RESTARTS   AGE   IP           NODE
   virt-launcher-rocky1-x7k2p   2/2     Running   0          2d    10.42.0.37   rocky
   ```
   How to read it: the VMI's IP and the launcher pod's IP are **the same**. That is the address the cluster uses for the VM. If the VMI isn't `Running`, start it and wait:

   ```bash
   virtctl -n vms start rocky1
   ```

2. **Now ask the guest what it thinks its address is.**
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'ip -4 a show eth0; ip route; cat /etc/resolv.conf'
   ```
   This week uses plain `virtctl ssh` rather than week 23's `vssh` function: rocky1's disk is persistent, so its host key no longer changes at every restart and is worth checking. The first time, answer `yes` to save it. You should see roughly:
   ```text Expected output, roughly
   2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1450 ...
       inet 10.0.2.2/24 brd 10.0.2.255 scope global dynamic noprefixroute eth0
   default via 10.0.2.1 dev eth0 proto dhcp src 10.0.2.2 metric 100
   10.0.2.0/24 dev eth0 proto kernel scope link src 10.0.2.2 metric 100
   search vms.svc.cluster.local svc.cluster.local cluster.local
   nameserver 10.43.0.10
   ```
   The guest believes it is `10.0.2.2` behind gateway `10.0.2.1`: the lodger's room number. Its DNS server is the cluster DNS Service (`10.43.0.10` on K3s) and the search list is the pod's. The MTU (1450 here) is copied from the pod network, which is smaller than 1500 because Flannel wraps packets.

3. **From inside the guest, reach the cluster and the internet.**
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'getent hosts kubernetes.default.svc.cluster.local; curl -sk https://kubernetes.default.svc/healthz; echo; curl -sI https://dl.rockylinux.org | head -1'
   ```
   You should see an address like `10.43.0.1  kubernetes.default.svc.cluster.local`, then `ok` (or a `401`/`403` JSON message, which still proves the API server answered), then `HTTP/2 200` (or a 301/302). DNS failing here means the guest didn't get the cluster DNS server: look at `/etc/resolv.conf` again.

4. **From a normal pod, reach the VM at its pod IP.**
   ```bash
   VMIP=$(kubectl -n vms get vmi rocky1 -o jsonpath='{.status.interfaces[0].ipAddress}'); echo $VMIP
   kubectl -n vms run nettest --rm -it --restart=Never --image=busybox -- nc -zv -w 3 $VMIP 22
   ```
   You should see `10.42.0.37 (10.42.0.37:22) open` and then `pod "nettest" deleted`. The pod knocked on the flat's front door at port 22 and the router passed it to the guest's SSH daemon. If you see `timed out`, check that the VMI is Running and that you haven't got NetworkPolicies in `vms` yet (`kubectl -n vms get netpol` should say no resources).

5. **Look at the plumbing inside the launcher pod (read-only).** The QEMU process for rocky1 runs inside the launcher pod's network namespace, so you can borrow its namespace from the host with `nsenter`:
   ```bash
   PID=$(pgrep -f 'guest=vms_rocky1' | head -1); echo $PID
   sudo nsenter -t $PID -n ip -4 a
   sudo nsenter -t $PID -n nft list ruleset | head -40
   ```
   You should see `eth0` with the pod IP, and `k6t-eth0` with `10.0.2.1/24`. In the nftables output look for a `nat` table with chains whose names start with `KUBEVIRT_` (something like `KUBEVIRT_PREINBOUND` and `KUBEVIRT_POSTINBOUND`) and rules mentioning `dnat to 10.0.2.2` and `snat` or `masquerade`. Those rules *are* the hallway router. Exact chain names vary between KubeVirt releases; what matters is that you find the DNAT to `10.0.2.2`. If `pgrep` prints nothing, the process name differs on your release: try `pgrep -af qemu` and pick the line containing `rocky1`.

6. **Break it on purpose: forward only port 22.** In `apps/vms/rocky1/vm.yaml`, change the interface to:
   ```yaml Interface with a ports list
             interfaces:
               - name: default
                 masquerade: {}
                 ports:
                   - name: ssh
                     port: 22
   ```
   Apply and restart (interface changes only take effect in a new launcher pod):
   ```bash
   kubectl apply -f apps/vms/rocky1/vm.yaml && virtctl -n vms restart rocky1
   kubectl -n vms wait vmi rocky1 --for condition=Ready --timeout=5m
   ```
   In one terminal, start a throwaway web server in the guest (it runs until you press `Ctrl+C`):
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'python3 -m http.server 8000'
   ```
   In a second terminal test both ports from a pod:
   ```bash
   VMIP=$(kubectl -n vms get vmi rocky1 -o jsonpath='{.status.interfaces[0].ipAddress}')
   kubectl -n vms run nettest --rm -it --restart=Never --image=busybox -- sh -c "nc -zv -w 3 $VMIP 22; nc -zv -w 3 $VMIP 8000"
   ```
   You should see port 22 `open` and port 8000 `timed out` or `Connection refused`. What it teaches: the `ports` list is a filter at the front door of the pod. The guest was listening on 8000, but nothing forwarded it in. Stop the web server with `Ctrl+C`, remove the `ports` list, apply, and restart again.

7. **Write it down and commit.** In `notes/week-25.md`, write the path of one packet from a pod to the guest's SSH daemon, in your own words, using the addresses from your cluster (pod IP, DNAT, `k6t-eth0`, `10.0.2.2`). Then:
   ```bash
   git add notes apps/vms && git commit -m "notes: week 25 masquerade traffic path"
   ```

:::details Break/fix answer (try it first)
Port 22 answers (`open`) because it is on the `ports` list. Port 8000 times out or is refused even though the guest is listening on it: the list is a filter at the pod's front door, and 8000 was never forwarded in. With no `ports` list, every port is forwarded. Removing the list and restarting puts it back.
:::

### Check yourself

:::details What IP does the guest have on eth0 with masquerade, and what IP does the cluster see?
The guest has `10.0.2.2/24` with gateway `10.0.2.1`, handed out by KubeVirt's DHCP server inside the launcher pod. The cluster sees the launcher pod's IP (from `10.42.0.0/16` on lab-k3s), and NAT rules in the pod translate between the two.
:::

:::details What does the `ports` list on a masquerade interface do?
It limits which ports are forwarded from the pod IP into the guest. With no list, all ports are forwarded. With a list, only those are, even if the guest listens on others.
:::

:::details Why does NetworkPolicy work on a VM without anything KubeVirt-specific?
NetworkPolicy acts on pods, selected by labels. The VM's traffic enters and leaves through the launcher pod, which carries the labels from the VM template. So a policy that selects those labels filters the VM's traffic like any pod's.
:::

:::details Why is masquerade, not bridge, the default binding on the pod network?
With masquerade the guest's own address (`10.0.2.2`) never changes, so a VM can move to a new launcher pod with a new pod IP during live migration. With bridge binding the guest holds the pod IP itself, which would change under it.
:::

Extra reading (optional): the masquerade section of [Interfaces and Networks](https://kubevirt.io/user-guide/network/interfaces_and_networks/) in the KubeVirt user guide.

Docs: kvnet kvaccess

## Day 2: Services for SSH and web
Goal: Give rocky1 stable names with Services, reach it by name from a normal pod, and compare ClusterIP, NodePort and `virtctl expose`.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (20 min)

#### The problem: the pod IP is not an address you can rely on
Yesterday you reached rocky1 at `10.42.0.37`. Restart the VM and it gets a new launcher pod, and a new pod gets a new IP. Anything that had the old number written down is now knocking on an empty flat. You met this problem with Deployments in week 1, and the answer is the same: a **Service**.

#### The reception desk
A Service is a reception desk with a permanent phone number and a name on the door. Callers ring the desk (`rocky1-ssh`, or its ClusterIP), and the desk puts them through to whoever is currently sitting in the right room. The desk finds that person by a label, not by a room number, so when rocky1 moves to a new pod the desk simply updates its list. Where the analogy breaks down: a real receptionist would notice that the person in the room has fallen asleep. A Service only knows whether the *pod* is Ready, not whether the program inside the guest is answering. Day 3 shows why that matters.

#### How a Service finds a VM
```text Who the Service selects
VirtualMachine rocky1
  metadata.labels: app=rocky1           <- labels on the VM object itself: NOT copied to the pod
  spec.template.metadata.labels:
      app: rocky1                       <- copied to every launcher pod
                 │
                 ▼
Pod virt-launcher-rocky1-x7k2p  labels: app=rocky1, kubevirt.io=virt-launcher, vm.kubevirt.io/name=rocky1 ...
                 ▲
Service rocky1-ssh  selector: app=rocky1   -> EndpointSlice lists 10.42.0.37:22
```
1. KubeVirt copies the labels from `spec.template.metadata.labels` onto the launcher pod. Labels on the VM's own `metadata` stay on the VM object. Week 24's manifest has `app: rocky1` in both places, which is fine, but only the template one matters here.
2. The Service's selector picks every Ready pod with `app: rocky1`.
3. Kubernetes writes those pods' IPs into an **EndpointSlice** (the desk's phone list).
4. Traffic to the Service's ClusterIP, or its DNS name, is spread over the endpoints. Masquerade then forwards it into the guest, as on Day 1.

The Service's name becomes a DNS name: `rocky1-ssh.vms.svc.cluster.local`. Pods in `vms` can use the short name `rocky1-ssh`; pods in other namespaces use `rocky1-ssh.vms`. That is what the phase gate means by "reachable by name".

#### Three ways to make a Service

| Way | What you get | When to use it |
|---|---|---|
| ClusterIP (the default) | A virtual IP and DNS name, reachable only inside the cluster | Almost always: other pods talking to the VM |
| NodePort | Also opens a port (30000 to 32767) on every node's own address | Quick access from your desktop without an Ingress |
| `virtctl expose vm ...` | Writes a Service for you, copying the VM's template labels as the selector | Experiments. It isn't in git, so it disappears in a rebuild |

On lab-k3s a `LoadBalancer` Service also works: K3s's ServiceLB answers on the host's own address. You won't need it this week.

#### Reading the file before you write it
```yaml Part of apps/vms/rocky1/svc.yaml, annotated
apiVersion: v1
kind: Service
metadata:
  name: rocky1-ssh          # becomes the DNS name rocky1-ssh.vms.svc.cluster.local
  namespace: vms
spec:
  selector:
    app: rocky1             # matches the label on the launcher POD (from the VM template)
  ports:
    - name: ssh
      port: 22              # the port callers use on the Service
      targetPort: 22        # the port on the pod; masquerade forwards it into the guest
```
No `type:` means ClusterIP.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Service | A stable name and virtual IP in front of a changing set of pods |
| EndpointSlice | The list of pod IPs and ports a Service currently sends traffic to |
| ClusterIP | A Service's virtual IP, reachable only inside the cluster |
| NodePort | A Service type that also opens a high port on every node |
| `virtctl expose` | A shortcut that writes a Service for a VM |

### Do
1. **Check which labels the launcher pod really has.**
   ```bash
   kubectl -n vms get pod -l vm.kubevirt.io/name=rocky1 --show-labels
   ```
   You should see a long `LABELS` column that includes `app=rocky1` alongside KubeVirt's own labels such as `kubevirt.io=virt-launcher` and `vm.kubevirt.io/name=rocky1`. If `app=rocky1` is missing, it isn't in `spec.template.metadata.labels`: add it there, apply, and restart the VM.

2. **Write `apps/vms/rocky1/svc.yaml`** with two Services, `rocky1-ssh` (port 22) and `rocky1-web` (port 80), both ClusterIP and both selecting `app: rocky1`. Use the annotated example above for the first and write the second yourself. Apply and look at the endpoints:
   ```bash
   kubectl apply -f apps/vms/rocky1/svc.yaml
   kubectl -n vms get svc,endpointslices
   ```
   You should see roughly:
   ```text Expected output, roughly
   NAME                 TYPE        CLUSTER-IP     EXTERNAL-IP   PORT(S)   AGE
   service/rocky1-ssh   ClusterIP   10.43.88.12    <none>        22/TCP    5s
   service/rocky1-web   ClusterIP   10.43.201.7    <none>        80/TCP    5s

   NAME                                              ADDRESSTYPE   PORTS   ENDPOINTS    AGE
   endpointslice.discovery.k8s.io/rocky1-ssh-8xk2d   IPv4          22      10.42.0.37   5s
   endpointslice.discovery.k8s.io/rocky1-web-q4m7n   IPv4          80      10.42.0.37   5s
   ```
   Both slices point at the launcher pod's IP. That is the whole trick. `rocky1-web` has an endpoint even though nothing listens on port 80 in the guest yet, because the Service only checks that the *pod* is Ready. Day 3 fixes that.

3. **Reach the VM by name from a normal pod.** This throwaway Alpine pod installs an SSH client, checks the port, and tries to log in without a key:
   ```bash
   kubectl -n vms run sshclient --rm -it --restart=Never --image=alpine -- sh -c \
     'apk add -q openssh-client && nc -zv rocky1-ssh 22 && ssh -o StrictHostKeyChecking=no -o BatchMode=yes lab@rocky1-ssh true; echo exit=$?'
   ```
   You should see something like:
   ```text Expected output, roughly
   rocky1-ssh (10.43.88.12:22) open
   Warning: Permanently added 'rocky1-ssh' (ED25519) to the list of known hosts.
   lab@rocky1-ssh: Permission denied (publickey,gssapi-keyex,gssapi-with-mic).
   exit=255
   ```
   `Permission denied` is the success signal here: you reached rocky1's SSH daemon *by name*, and it refused you only because the pod has no key. A `Could not resolve hostname` error means DNS: check the Service name and namespace. A timeout means no endpoints: go back to step 2.

4. **Try `virtctl expose` with a NodePort and connect from your desktop.**
   ```bash
   virtctl -n vms expose vm rocky1 --name rocky1-np --type NodePort --port 22
   kubectl -n vms get svc rocky1-np
   ```
   You should see `rocky1-np   NodePort   10.43.x.x   <none>   22:31522/TCP`. The number after the colon (here `31522`) is the node port. Open it in the host's firewall, then from your desktop:
   ```bash
   sudo firewall-cmd --add-port=31522/tcp          # on the lab-k3s host; not --permanent, it's temporary
   ssh -p 31522 lab@<lab-k3s host IP>               # on your desktop, with the key you gave rocky1
   ```
   You should land in rocky1's shell (`[lab@rocky1 ~]$`). Leave with `exit`. Look at what virtctl wrote: `kubectl -n vms get svc rocky1-np -o yaml | grep -A3 selector`. It copied the template labels as the selector, probably more of them than you would write by hand. Then clean up:
   ```bash
   kubectl -n vms delete svc rocky1-np
   sudo firewall-cmd --remove-port=31522/tcp
   ```

5. **Break it on purpose: a typo in the selector.** Change `rocky1-ssh`'s selector to `app: rocky-1`, apply, and look:
   ```bash
   kubectl apply -f apps/vms/rocky1/svc.yaml
   kubectl -n vms get endpointslices -l kubernetes.io/service-name=rocky1-ssh
   kubectl -n vms run nettest --rm -it --restart=Never --image=busybox -- nc -zv -w 3 rocky1-ssh 22
   ```
   You should see the slice with `ENDPOINTS <unset>` and the `nc` test `timed out` (with kube-proxy in iptables mode, a ClusterIP with no endpoints usually rejects or drops; either way, nothing answers). What it teaches: the name still resolves, because the Service exists, but the desk has nobody on its list. **An empty endpoint list is the first thing to check whenever a Service "doesn't work".** Fix the selector and apply again.

6. **Commit.**
   ```bash
   git add apps/vms/rocky1/svc.yaml && git commit -m "feat: rocky1 services"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml apps/vms/rocky1/svc.yaml
apiVersion: v1
kind: Service
metadata:
  name: rocky1-ssh
  namespace: vms
spec:
  selector:
    app: rocky1
  ports:
    - name: ssh
      port: 22
      targetPort: 22
---
apiVersion: v1
kind: Service
metadata:
  name: rocky1-web
  namespace: vms
spec:
  selector:
    app: rocky1
  ports:
    - name: http
      port: 80
      targetPort: 80
```
:::

### Check yourself

:::details Where must the label a Service selects be set on a VirtualMachine?
In `spec.template.metadata.labels`. KubeVirt copies those onto the launcher pod, which is what the Service selects. Labels in the VM object's own `metadata` stay on the VM object.
:::

:::details What DNS name does a pod in another namespace use for rocky1's SSH Service?
`rocky1-ssh.vms` (short form) or `rocky1-ssh.vms.svc.cluster.local` (full form). The bare name `rocky1-ssh` only works from inside the `vms` namespace.
:::

:::details What did the client see when the Service had no endpoints, and how did you confirm the cause?
The name resolved but the connection timed out or was refused. `kubectl get endpointslices` showed no endpoints, which pointed to a selector that matches no pod.
:::

:::details Why write the Service in YAML instead of using `virtctl expose`?
`virtctl expose` creates the Service only in the live cluster. It isn't in git, so a rebuild from the repo would lose it, and the gate requires everything to be defined in git.
:::

Extra reading (optional): [Service objects](https://kubevirt.io/user-guide/network/service_objects/) in the KubeVirt user guide shows `virtctl expose` for each Service type.

Docs: kvsvc svc dns

## Day 3: A web app in the VM behind an Ingress
Goal: Install a web server inside rocky1 with cloud-init, and publish it through Traefik with an Ingress.

:::note
**Outside reading needed today: none.** Everything you need is on this page, including a reminder of the week 5 certificate commands.
:::

### Learn (20 min)

#### The problem: hand-installed software is invisible to git
If you SSH into rocky1 and type `dnf install nginx`, it works, but the repo knows nothing about it. Rebuild rocky1 from its image and nginx is gone, and nobody can tell from the manifest that it was ever there. The whole course is built on "the file in git is the truth", so the software inside the VM has to be described in a file too.

For a VM, that file is the **cloud-init** user data, which since week 24 lives in `~/rocky1-userdata.yaml` (kept out of git) and reaches the VM through the `rocky1-userdata` Secret. You met cloud-init in week 23: a program in the cloud image that reads a "cloud-config" at boot and acts on it. Three of its sections do most of the work:
- `packages`: install these with `dnf`.
- `write_files`: create these files with this content.
- `runcmd`: run these commands.

#### The catch: cloud-init runs most things once
Cloud-init remembers which machine it has already set up (it stores state under `/var/lib/cloud`). `packages`, `write_files` and `runcmd` run only on the **first boot of an instance**. If you change the user data and reboot, cloud-init says "I've done this machine already" and skips them. A brand-new VM from git always gets the full treatment, but your existing rocky1 needs a nudge: `cloud-init clean` wipes that memory, so the next boot counts as a first boot again.

One more ordering trap: cloud-init writes `write_files` *before* it installs `packages`. If you write nginx's `index.html` and then the nginx package installs, the package can overwrite your file. `defer: true` on a file tells cloud-init to write it at the end, after packages are installed.

#### The request path, end to end
An Ingress for a VM is exactly the same as for a pod. Traefik doesn't know or care that a VM is at the end.

```text From your browser to nginx in the guest
browser ──► host IP :80  (Traefik, published by K3s ServiceLB)
             │ Host: rocky1.lab.test matches the Ingress rule
             ▼
           Service rocky1-web :80 ──► endpoint 10.42.0.37:80 (launcher pod)
             │ masquerade DNAT
             ▼
           guest 10.0.2.2:80 ──► nginx
```

There is one layer a pod doesn't have: **the guest's own firewall**. If firewalld runs inside rocky1 and doesn't allow port 80, the packet gets all the way into the guest and is then dropped. The Rocky cloud image normally ships without firewalld running, but check rather than assume.

#### What the Service doesn't know: readiness
Yesterday's catch, now in practice. A Service sends traffic to pods that are **Ready**. Without help, a launcher pod is Ready when the VM is running, whether or not nginx inside it is working. So if nginx stops, the Service still sends traffic, Traefik connects, the guest refuses, and you get a **502 Bad Gateway**.

A **readiness probe** on the VM fixes that. It goes in `spec.template.spec.readinessProbe`, has the same shape as a pod's, and KubeVirt makes it check the guest's port 80. When the probe fails, the pod is marked not Ready, the endpoint is removed, and Traefik answers **503 Service Unavailable** instead. A 503 says "nobody healthy to send you to", which is a far more honest answer than a 502.

#### The cloud-config you will add, annotated
```yaml Cloud-config additions, annotated
#cloud-config
packages:
  - qemu-guest-agent
  - nginx                        # installed with dnf on first boot
write_files:
  - path: /usr/share/nginx/html/index.html
    defer: true                  # write AFTER packages, so the nginx package can't overwrite it
    content: |
      <h1>Hello from the rocky1 VM</h1>
runcmd:                          # each item is a command as a list of words
  - [systemctl, enable, --now, qemu-guest-agent]
  - [systemctl, enable, --now, nginx]
```
Keep everything that's already in rocky1's cloud-config (hostname, the `lab` user and its key) and add only the lines that are new.

#### Words you just met

| Word | Plain meaning |
|---|---|
| cloud-init | The program in the guest image that applies the cloud-config at boot |
| `cloud-init clean` | Forget that this machine was set up, so the next boot runs everything again |
| `defer: true` | Write this file at the end of cloud-init, after packages are installed |
| Ingress | Rules telling the Ingress controller (Traefik) which hostname goes to which Service |
| Readiness probe | A regular check; failing it removes the pod from Service endpoints |
| 502 / 503 | 502: the backend was reached but failed. 503: there was no healthy backend to try |

### Do
1. **Add nginx to rocky1's cloud-config.** Edit `~/rocky1-userdata.yaml` (not `vm.yaml`) and add the lines from the annotated example to it. Then run the script from week 24 Day 6, which re-creates the `rocky1-userdata` Secret from that file and applies the kustomization, and restart so the VM gets a fresh cloud-init disk with the new user data:
   ```bash
   apps/vms/rocky1/apply.sh
   virtctl -n vms restart rocky1
   kubectl -n vms wait vmi rocky1 --for condition=Ready --timeout=5m
   ```
   You should see `secret/rocky1-userdata configured`, `VM rocky1 was scheduled to restart`, then `condition met`.

2. **Make cloud-init run again.** The restart gave the guest the new user data, but cloud-init remembers it already set rocky1 up. Clear its memory and reboot:
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'sudo cloud-init clean --logs --reboot'
   ```
   The connection drops as the guest reboots; that's expected. Wait a minute or two, then check:
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'cloud-init status --wait; systemctl is-active nginx; curl -s localhost | head -3; sudo firewall-cmd --state 2>/dev/null || echo no-firewalld'
   ```
   You should see `status: done`, `active`, `<h1>Hello from the rocky1 VM</h1>` and either `no-firewalld` or `not running`. If SSH refuses with a "host key has changed" warning, that's because `cloud-init clean` made the guest generate new host keys: the warning names a known-hosts file and line number, so delete that line and try again. If `status: error`, read `sudo cloud-init status --long` in the guest; a YAML indentation slip in the user data is the usual cause. If firewalld *is* running, add `- [firewall-cmd, --permanent, --add-service=http]` and `- [firewall-cmd, --reload]` to `runcmd` and repeat steps 1 and 2.

3. **Reach it from a pod through the Service.**
   ```bash
   kubectl -n vms run webtest --rm -it --restart=Never --image=busybox -- wget -qO- http://rocky1-web
   ```
   You should see the `<h1>` line. That's the Service from Day 2 finally having something to connect to.

4. **Write the Ingress.** Create `apps/vms/rocky1/ingress.yaml`: an Ingress named `rocky1` in `vms`, `ingressClassName: traefik`, one rule for host `rocky1.lab.test`, path `/` with `pathType: Prefix`, backend Service `rocky1-web` port `80`. It's the same shape as your week 1 Ingress. Apply and test with an explicit `Host` header, which works before you touch any hosts file:
   ```bash
   kubectl apply -f apps/vms/rocky1/ingress.yaml
   kubectl -n vms get ingress rocky1
   curl -s -H 'Host: rocky1.lab.test' http://<lab-k3s host IP>/
   ```
   You should see the Ingress with `CLASS traefik` and `HOSTS rocky1.lab.test`, and curl prints the `<h1>` line. A `404 page not found` comes from Traefik itself and means no rule matched: check the host name spelling and the `ingressClassName`. Then add `<lab-k3s host IP>  rocky1.lab.test` to `/etc/hosts` on your desktop and browse to `http://rocky1.lab.test`.

5. **Add HTTPS.** As in week 5, make a self-signed certificate, store it in a TLS Secret (not in git), and add a `tls` section to the Ingress:
   ```bash
   openssl req -x509 -newkey rsa:2048 -nodes -days 365 -keyout /tmp/rocky1.key -out /tmp/rocky1.crt \
     -subj "/CN=rocky1.lab.test" -addext "subjectAltName=DNS:rocky1.lab.test"
   kubectl -n vms create secret tls rocky1-tls --cert=/tmp/rocky1.crt --key=/tmp/rocky1.key
   rm /tmp/rocky1.key
   ```
   Add to the Ingress `spec`:
   ```yaml
     tls:
       - hosts: [rocky1.lab.test]
         secretName: rocky1-tls
   ```
   Apply and test: `curl -sk https://rocky1.lab.test/` (from the desktop with the hosts entry). `-k` accepts the self-signed certificate. You should see the `<h1>` line.

6. **Break it on purpose: stop nginx in the guest.**
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'sudo systemctl stop nginx'
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: rocky1.lab.test' http://<lab-k3s host IP>/
   kubectl -n vms get endpointslices -l kubernetes.io/service-name=rocky1-web
   ```
   You should see `502` and the endpoint **still listed**. Read the layers: Traefik reached the Service, the Service still had the pod (the pod is Ready because the VM is running), and the guest refused the connection. Now add the readiness probe to `spec.template.spec` in `vm.yaml` (see the reference below), apply, and restart rocky1 (probe changes need a new launcher pod). Start nginx if the restart didn't (`systemctl start nginx` inside the guest, via `virtctl ssh`), then stop it again and repeat the three commands. Within about 30 seconds you should see `503`, the endpoint gone (`<unset>`), and `kubectl -n vms get vmi rocky1` showing `READY False`. Start nginx again and watch everything recover. What it teaches: a VM is a pod with a whole operating system inside, so "the pod is fine" tells you very little unless you add a probe.

7. **Commit.** The TLS Secret stays out of git; only the Ingress and the VM change go in.
   ```bash
   git add apps/vms/rocky1 && git commit -m "feat: nginx in rocky1 behind traefik ingress"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml apps/vms/rocky1/ingress.yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: rocky1
  namespace: vms
spec:
  ingressClassName: traefik
  tls:
    - hosts: [rocky1.lab.test]
      secretName: rocky1-tls
  rules:
    - host: rocky1.lab.test
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: rocky1-web
                port:
                  number: 80
```
```yaml Readiness probe in the VM template spec (same level as domain:)
      readinessProbe:
        httpGet:
          port: 80
        initialDelaySeconds: 60
        periodSeconds: 10
        failureThreshold: 3
```
:::

### Check yourself

:::details Why install nginx with cloud-init rather than by hand?
So the VM's definition plus its user data describe the whole server. A VM rebuilt from the image, the manifest and the user data file comes back with nginx and the page; one set up by hand comes back without them.
:::

:::details You changed the user data and rebooted, but nginx wasn't installed. Why?
Cloud-init runs `packages`, `write_files` and `runcmd` only on an instance's first boot. You need a fresh instance or `cloud-init clean` before the next boot. Also, the Secret must be updated and the VM restarted (not just the guest rebooted) to get the new user data at all.
:::

:::details With nginx stopped, why did the Service keep its endpoint until you added a readiness probe?
Endpoints follow pod readiness. Without a probe the launcher pod is Ready whenever the VM is running, regardless of what runs inside it. The probe made readiness depend on port 80 answering.
:::

:::details What extra firewall layer can a VM have that a pod doesn't?
The guest's own firewall (firewalld on Rocky). Traffic can pass the Service and masquerade and still be dropped inside the guest.
:::

Docs: ing kvsvc kvprobes

## Day 4: Optional: a second network with Multus and a bridge
Goal: Attach rocky1 to the libvirt network on the host as a second interface, using Multus and the bridge CNI plugin, so lab machines can reach it directly.

:::note
**Outside reading needed today (only if you do this optional day):** the K3s documentation page **"Multus and IPAM plugins"** (Docs link `k3smultus` at the bottom of this day). Read the section that installs Multus with a K3s `HelmChart`, and copy its manifest. Why you must read it: Multus has to be told where K3s keeps its CNI configuration and plugin binaries. Those paths are K3s-specific and have changed between K3s releases, so this page can't promise values that match your version. Read it before step 1. About 10 minutes.

This day is optional. If you're short of time, skip to Day 5; nothing later depends on it, and the gate doesn't use it.
:::

### Learn (25 min)

#### The problem: one pod, one network card
Every pod gets exactly one network interface, on the pod network. For containers that's almost always enough. VMs are different: real servers often have two network cards, for example one on the application network and one on a management or storage LAN. A VM imported from an old data centre may expect a fixed address on a specific LAN. For that, the VM needs a second network card plugged into something other than the pod network.

#### The extension lead
Kubernetes asks one **CNI plugin** (on K3s, Flannel) to wire up each new pod. CNI (Container Network Interface) is just the rule for how Kubernetes says "this pod needs networking, please plug it in".

**Multus** is an extension lead plugged into that socket. Kubernetes still calls one plugin, now Multus, and Multus calls Flannel for the first interface exactly as before. Then it looks at the pod's annotations and, for each extra network asked for, calls another CNI plugin to add another interface. Where the analogy breaks down: an extension lead doesn't change the first socket, and Multus mostly doesn't either, but because Multus now sits in front of Flannel, a broken Multus can break networking for *every new pod*, not only VMs. Treat it with care.

```text What Multus adds
                    kubelet: "network for this new pod, please"
                               │
                            Multus
               ┌───────────────┴────────────────┐
         Flannel (always)                 bridge plugin (only if asked)
               │                                 │
     eth0 on pod network 10.42.x.x       net1 on virbr0 → 192.168.122.0/24
```

#### What describes the extra network: the NAD
The extra networks are Kubernetes objects called **NetworkAttachmentDefinitions** (NADs, API group `k8s.cni.cncf.io/v1`). A NAD is mostly a block of CNI JSON: which plugin to call and its settings.

```yaml NAD, annotated
apiVersion: k8s.cni.cncf.io/v1
kind: NetworkAttachmentDefinition
metadata:
  name: libvirt-br          # VMs refer to this name
  namespace: vms            # usable by VMs in this namespace
spec:
  config: |                 # plain CNI configuration, as a JSON string
    {
      "cniVersion": "0.3.1",
      "name": "libvirt-br",
      "type": "bridge",      # the CNI "bridge" plugin, which K3s ships with
      "bridge": "virbr0",    # an EXISTING Linux bridge on the node: libvirt's default network
      "ipam": {}             # no address management: the plugin hands out no IP
    }
```

The `bridge` plugin connects the pod's extra interface to a Linux bridge on the node, like plugging a cable into a switch. `virbr0` is the switch libvirt created for its `default` network, the one your lab-kubeadm VMs use (`192.168.122.0/24`, see the baseline page). So rocky1's second card ends up on the same "switch" as `cp1`, `worker1` and the rest.

Why `"ipam": {}`? IPAM (IP Address Management) is the part of CNI that picks an address. Here you want the opposite: you want the *guest* to ask for an address with DHCP, and libvirt already runs a DHCP server (dnsmasq) on `virbr0`. Empty IPAM means "just plug the cable in".

#### On the VM side
The VM needs a second interface and a second network, linked by name:
```yaml VM spec additions, annotated
        interfaces:
          - name: default
            masquerade: {}        # unchanged: pod network
          - name: lan
            bridge: {}            # bridge binding: the guest's NIC sits directly on virbr0 (no NAT)
      networks:
        - name: default
          pod: {}
        - name: lan
          multus:
            networkName: libvirt-br   # the NAD's name (same namespace)
```
Bridge binding is fine here. The live-migration limit from Day 1 is about bridge binding on the *pod* network. On a secondary network the guest's MAC address and L2 segment travel with it, so KubeVirt allows migration as long as the target node has the same bridge. On single-node lab-k3s that's moot anyway.

#### Words you just met

| Word | Plain meaning |
|---|---|
| CNI | The standard way Kubernetes asks a plugin to wire up a pod's networking |
| Multus | A CNI plugin that calls other plugins, so a pod can have several interfaces |
| NetworkAttachmentDefinition (NAD) | An object holding the CNI config for one extra network |
| `bridge` plugin | A CNI plugin that connects an interface to a Linux bridge on the node |
| IPAM | The part of CNI that assigns IP addresses; empty here so the guest uses DHCP |
| `virbr0` | libvirt's bridge for the `default` network, `192.168.122.0/24` |

### Do
1. **Install Multus from the K3s docs.** Save the `HelmChart` manifest you copied from the K3s page (the variant that needs no extra IPAM daemon) as `clusters/lab-k3s/multus/multus.yaml`. Its shape is roughly this; use the paths and settings from the page, not from here:
   ```yaml Shape only: copy the real values from the K3s docs
   apiVersion: helm.cattle.io/v1
   kind: HelmChart
   metadata:
     name: multus
     namespace: kube-system
   spec:
     repo: https://rke2-charts.rancher.io
     chart: rke2-multus
     targetNamespace: kube-system
     valuesContent: |-
       # cni_conf paths for K3s go here, exactly as the K3s page shows
   ```
   Apply and check:
   ```bash
   kubectl apply -f clusters/lab-k3s/multus/multus.yaml
   kubectl -n kube-system get pods | grep -i multus
   kubectl get crd network-attachment-definitions.k8s.cni.cncf.io
   ```
   You should see a `helm-install-multus-...` job `Completed`, a `multus-...` pod `Running`, and the CRD listed. Then prove normal pods still work: `kubectl -n default run ping --rm -it --restart=Never --image=busybox -- nslookup kubernetes.default.svc.cluster.local` should start a pod within seconds and print `Address: 10.43.0.1`. If new pods are stuck in `ContainerCreating` with CNI errors in `kubectl describe pod`, Multus is misconfigured: delete the HelmChart, then look in K3s's CNI config folder (the K3s page names it) for a leftover `00-multus.conf` and remove it, because a stale file there keeps breaking new pods.

2. **Check the bridge on the host.**
   ```bash
   ip -4 a show virbr0
   sudo virsh net-dumpxml default | grep -E 'bridge|range'
   ```
   You should see `inet 192.168.122.1/24` on `virbr0`, a `<bridge name='virbr0' .../>` line and a DHCP `<range start='192.168.122.2' end='192.168.122.254'/>` (your range may be narrower). If `virbr0` doesn't exist, the libvirt `default` network isn't started: `sudo virsh net-start default`.

3. **Write the NAD** as `apps/vms/rocky1/nad-libvirt.yaml`, from the annotated version above, and apply it:
   ```bash
   kubectl apply -f apps/vms/rocky1/nad-libvirt.yaml
   kubectl -n vms get network-attachment-definitions
   ```
   You should see `libvirt-br` listed.

4. **Give rocky1 a second network card.** Add the `lan` interface and network to `vm.yaml` as in the annotated example, apply, and restart:
   ```bash
   kubectl apply -f apps/vms/rocky1/vm.yaml && virtctl -n vms restart rocky1
   kubectl -n vms wait vmi rocky1 --for condition=Ready --timeout=5m
   kubectl -n vms get vmi rocky1 -o jsonpath='{range .status.interfaces[*]}{.name}{" "}{.ipAddress}{" "}{.interfaceName}{"\n"}{end}'
   ```
   You should see two lines, roughly `default 10.42.0.41 eth0` and `lan 192.168.122.143 eth1`. The `lan` address only appears once the guest agent reports it; if it's empty, look inside:
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'ip -4 a; nmcli device status'
   ```
   If `eth1` is there but `disconnected`, bring it up by running this inside the guest (in the same ssh command) and check again:

   ```bash
   sudo nmcli device connect eth1
   ```

   Then from the host, and from a lab-kubeadm VM if one is running, ping the address (use yours instead of `192.168.122.143`):

   ```bash
   ping -c 3 192.168.122.143
   ```

   You should see replies. You've reached a Kubernetes VM directly from the libvirt LAN, with no Service and no NAT.

   Also look at what Multus recorded on the launcher pod:
   ```bash
   kubectl -n vms get pod -l vm.kubevirt.io/name=rocky1 -o jsonpath='{.metadata.annotations.k8s\.v1\.cni\.cncf\.io/network-status}' | jq
   ```
   You should see two entries: the default `flannel` network (marked `"default": true`) and `vms/libvirt-br`.

5. **Break it on purpose: a bridge that doesn't exist.** Change `"bridge": "virbr0"` to `"virbr9"` in the NAD, apply, restart rocky1, and read the events:
   ```bash
   kubectl apply -f apps/vms/rocky1/nad-libvirt.yaml && virtctl -n vms restart rocky1
   kubectl -n vms get pods -l vm.kubevirt.io/name=rocky1
   kubectl -n vms describe pod -l vm.kubevirt.io/name=rocky1 | grep -A3 FailedCreatePodSandBox
   ```
   You should see the launcher pod stuck in `ContainerCreating` and an event roughly like `Failed to create pod sandbox: ... error adding container to network "libvirt-br": ... could not lookup "virbr9": Link not found` (the exact wording depends on the plugin version). What it teaches: a broken secondary network stops the **whole pod** from starting, so the VM doesn't boot at all. Put `virbr0` back, apply and restart. If the second NIC never got a DHCP address on your host in step 4, write down what you tried. Host firewall and libvirt rules decide this, and it's fine to remove the second interface and move on.

6. **Commit what worked.**
   ```bash
   git add clusters/lab-k3s/multus apps/vms/rocky1 && git commit -m "feat: optional multus bridge to libvirt network"
   ```

### Check yourself

:::details What does Multus add, and what does it leave to the cluster's main CNI?
Multus adds extra interfaces described by NetworkAttachmentDefinitions. The first interface, on the pod network, is still created by the main CNI (Flannel on K3s), which Multus calls first.
:::

:::details Why can the guest get a 192.168.122.x address with no IPAM in the NAD?
The bridge plugin only connects the interface to `virbr0`. The guest then asks for an address with DHCP like any machine on that LAN, and libvirt's dnsmasq on `virbr0` answers.
:::

:::details Which binding does the secondary interface use, and what does that mean for live migration?
`bridge`. On a secondary (Multus) network KubeVirt still allows live migration, provided the target node has the same network. The restriction you met on Day 1 applies to bridge binding on the pod network.
:::

:::details Why is a broken Multus install more dangerous than a broken VM?
Multus sits in front of the main CNI, so if it's misconfigured every new pod in the cluster can fail to get networking, not just VMs.
:::

Docs: multus k3smultus kvnet

## Day 5: NetworkPolicy on a VM
Goal: Lock rocky1 down with NetworkPolicy: default deny, then allow SSH from an admin pod, HTTP from Traefik, and DNS out.

:::note
**Outside reading needed today: none.** Everything you need is on this page, including a recap of NetworkPolicy from the earlier weeks.
:::

### Learn (20 min)

#### The problem: on the pod network, everyone can knock
Right now any pod in the cluster can reach rocky1 on any port, and rocky1 can reach anything, including the internet. A real server would sit behind a firewall that allows only what it needs: SSH from admins, HTTP from the web front end, DNS out. In Kubernetes that firewall is **NetworkPolicy**, and because a VM's traffic goes through its launcher pod, the same policies you wrote for pods work for VMs without any changes. KubeVirt's own docs say VMs and pods are treated the same.

#### The guest list
Think of a NetworkPolicy as a guest list on a door.
- With no policy selecting a pod, there is no list: everyone gets in and out.
- As soon as **any** policy selects a pod for a direction (Ingress = in, Egress = out), that direction switches to "only people on a list". The lists of every policy that selects the pod are **added together**: policies can only allow, never deny.
- So the usual pattern is a **default-deny** policy that selects every pod and allows nothing, and then small policies that each add one allowed path.

Where the analogy breaks down: the bouncer only stands at one door, the pod-network interface. Traffic on a second interface added by Multus (Day 4) never passes that door, so NetworkPolicy doesn't see it. A secondary network needs its own controls (the guest's firewall, or the host's).

On lab-k3s, policies are enforced by the NetworkPolicy controller embedded in K3s, so no extra install is needed.

#### Who exactly is "Traefik"?
The trickiest rule is "allow HTTP from Traefik". The request reaches rocky1 from the Traefik pod, which lives in `kube-system`. A `from` entry can contain a `namespaceSelector` and a `podSelector`:

```yaml The difference one dash makes
from:
  - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: kube-system}}
    podSelector: {matchLabels: {app.kubernetes.io/name: traefik}}
    # ONE entry with both: pods labelled traefik AND in kube-system

from:
  - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: kube-system}}
  - podSelector: {matchLabels: {app.kubernetes.io/name: traefik}}
    # TWO entries: anything in kube-system, OR traefik-labelled pods in THIS namespace (vms)
```
A `podSelector` on its own always means "pods in the policy's own namespace". Leaving out the `namespaceSelector` therefore looks for Traefik in `vms`, finds nothing, and blocks the Ingress. That is today's break-it. `kubernetes.io/metadata.name` is a label Kubernetes puts on every namespace automatically, holding its name.

#### Don't forget DNS
Once an Egress policy selects a pod, its outbound traffic is limited to what the policies list, and that includes DNS lookups, which almost everything starts with. So an egress policy always needs "allow CoreDNS on port 53, UDP and TCP". On K3s, CoreDNS pods are in `kube-system` with the label `k8s-app: kube-dns`. Today only rocky1 gets an egress policy: restricting every pod's egress would also stop your own test pods from reaching rocky1.

#### One policy, annotated
```yaml rocky1-ssh, annotated
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: rocky1-ssh
  namespace: vms
spec:
  podSelector:
    matchLabels:
      app: rocky1            # which pods this protects: rocky1's launcher pod
  policyTypes: [Ingress]     # this policy is about traffic coming IN
  ingress:
    - from:
        - podSelector:
            matchLabels:
              role: admin    # only pods labelled role=admin in namespace vms
      ports:
        - {protocol: TCP, port: 22}   # the port on the pod, which masquerade forwards to the guest
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| NetworkPolicy | A list of allowed traffic for the pods it selects |
| Default deny | A policy selecting all pods and allowing nothing, so only explicit allows work |
| `policyTypes` | Which directions this policy restricts: Ingress, Egress or both |
| `namespaceSelector` | Choose source or destination pods by their namespace's labels |
| `kubernetes.io/metadata.name` | Automatic label on every namespace holding its name |

### Do
1. **Write four policies** in `apps/vms/netpol/policies.yaml`, all in namespace `vms`:
   - `default-deny`: `podSelector: {}`, `policyTypes: [Ingress]`, no rules.
   - `allow-dns`: selects `app: rocky1`, `policyTypes: [Egress]`, and allows only CoreDNS (`k8s-app: kube-dns` in `kube-system`) on 53 UDP and TCP. It is rocky1's only egress rule.
   - `rocky1-ssh`: the annotated example above.
   - `rocky1-web`: ingress to `app: rocky1` on TCP 80 from pods labelled `app.kubernetes.io/name: traefik` in `kube-system` (one `from` entry with both selectors).

   Before applying, check the Traefik label is right on your cluster:
   ```bash
   kubectl -n kube-system get pods -l app.kubernetes.io/name=traefik
   ```
   You should see one `traefik-...` pod. If none, list the labels and use the one you see:

   ```bash
   kubectl -n kube-system get pods --show-labels | grep traefik
   ```

2. **Apply and test each path.**
   ```bash
   kubectl apply -f apps/vms/netpol/
   kubectl -n vms get netpol
   kubectl -n vms run admin --rm -it --restart=Never --labels=role=admin --image=busybox -- nc -zv -w 3 rocky1-ssh 22
   kubectl -n vms run other --rm -it --restart=Never --image=busybox -- nc -zv -w 3 rocky1-ssh 22
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: rocky1.lab.test' http://<lab-k3s host IP>/
   ```
   You should see four policies listed, then `rocky1-ssh (10.43.88.12:22) open` from `admin`, `nc: rocky1-ssh (10.43.88.12:22): Connection timed out` from `other`, and `200` from curl. Read it: `admin` matched the guest list; `other` resolved the name fine but its packets were silently dropped, which looks like a **timeout**, not a refusal. Also check `kubectl -n vms get vmi rocky1` still shows `READY True`. If the readiness probe from Day 3 started failing, your NetworkPolicy controller is blocking the kubelet's probe from the node, and you'd need a rule allowing the node's IP; K3s's controller normally lets node traffic through.

3. **Test the VM's outbound traffic.**
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'getent hosts kubernetes.default.svc.cluster.local; curl -sI -m 5 https://dl.rockylinux.org >/dev/null && echo reachable || echo blocked'
   ```
   You should see the API server's address, then `blocked` (curl gives up after 5 seconds). DNS is on rocky1's egress list; the internet isn't. If you want rocky1 to reach the internet for `dnf update`, you'd add an egress policy for `app: rocky1` to `0.0.0.0/0` on port 443 (and 80). Decide whether that belongs in git and write your decision in `notes/week-25.md`.

4. **Notice that `virtctl ssh` still worked** in step 3, even though no pod has `role: admin` here. `virtctl ssh` and `virtctl console` don't enter through the pod network's front door: they go from your kubectl through the API server and KubeVirt's per-node agent into the VM. Write down why that matters: NetworkPolicy protects the VM from other *workloads*, but anyone with RBAC permission to use `virtctl` on `vms` can still get in, so RBAC is part of the VM's security too. (If `virtctl ssh` is blocked on your release, note that instead.)

5. **Break it on purpose: drop the namespaceSelector.** In `rocky1-web`, delete the `namespaceSelector` lines so only `podSelector: app.kubernetes.io/name=traefik` remains, apply, and test:
   ```bash
   kubectl apply -f apps/vms/netpol/
   curl -s -o /dev/null -m 10 -w '%{http_code}\n' -H 'Host: rocky1.lab.test' http://<lab-k3s host IP>/
   ```
   You should see `504` (Traefik gave up waiting) or `000` (curl gave up first). What it teaches: a lone `podSelector` means "in *this* namespace", so the rule now admits Traefik pods in `vms`, of which there are none. Put the `namespaceSelector` back, apply, and you get `200` again.

6. **Commit.**
   ```bash
   git add apps/vms/netpol notes && git commit -m "feat: networkpolicy for vms namespace"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml apps/vms/netpol/policies.yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny
  namespace: vms
spec:
  podSelector: {}
  policyTypes: [Ingress]
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-dns
  namespace: vms
spec:
  podSelector:
    matchLabels:
      app: rocky1
  policyTypes: [Egress]
  egress:
    - to:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: kube-system
          podSelector:
            matchLabels:
              k8s-app: kube-dns
      ports:
        - {protocol: UDP, port: 53}
        - {protocol: TCP, port: 53}
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: rocky1-ssh
  namespace: vms
spec:
  podSelector:
    matchLabels:
      app: rocky1
  policyTypes: [Ingress]
  ingress:
    - from:
        - podSelector:
            matchLabels:
              role: admin
      ports:
        - {protocol: TCP, port: 22}
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: rocky1-web
  namespace: vms
spec:
  podSelector:
    matchLabels:
      app: rocky1
  policyTypes: [Ingress]
  ingress:
    - from:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: kube-system
          podSelector:
            matchLabels:
              app.kubernetes.io/name: traefik
      ports:
        - {protocol: TCP, port: 80}
```
:::

### Check yourself

:::details Why does a NetworkPolicy `podSelector` match a VM?
The VM's template labels are copied onto its launcher pod, and all its pod-network traffic passes through that pod. The policy selects the pod, so it filters the VM.
:::

:::details Which traffic does NetworkPolicy not see, and why?
Traffic on secondary interfaces added by Multus, such as the `virbr0` bridge from Day 4. NetworkPolicy is enforced on the pod-network interface only. Also `virtctl ssh`/`console`, which reach the VM through the API server rather than through the pod network.
:::

:::details Why did removing the `namespaceSelector` break the Ingress?
A `podSelector` without a `namespaceSelector` selects pods in the policy's own namespace (`vms`). Traefik runs in `kube-system`, so it no longer matched and its traffic was dropped.
:::

:::details Why did the blocked pod see a timeout rather than "connection refused"?
NetworkPolicy drops the packets silently. A refusal would need something to answer; a drop leaves the client waiting until it gives up.
:::

Docs: kvnp np npdecl

## Day 6 (weekend): Networking from git, and a gate rehearsal
Goal: Rebuild rocky1 with its Services, Ingress and policies from git, and rehearse the "reachable by name from a normal pod" part of the gate. Allow about 3 hours.

:::note
**Outside reading needed today: none.** This is a rehearsal of things you've done this week. Each step reminds you of the idea it uses, and worked answers are in the hidden boxes.
:::

### Learn (10 min)

#### What the gate asks, and what this weekend checks
The phase 6 gate, which you'll pass next weekend, says: *"A VM with an imported root disk and a data disk, reachable by name through a Service from a normal pod, defined entirely in git manifests, and recoverable after you delete and recreate it."* After this week you have every piece. Today checks they fit together, from the repo alone.

#### Why a rebuild only counts from the repo
If you rebuild by re-running commands from your shell history, you're testing your memory, not the repo. The honest test is: delete the objects, run **one** command that reads only the repo, and see what comes back. Anything missing was never in git.

#### Kustomize as the "one command"
You've used Kustomize since week 2. A `kustomization.yaml` is a list of files that belong together, and `kubectl apply -k <folder>` applies the whole list. One rule bites people today: **when a kustomization lists a folder, that folder must have its own `kustomization.yaml`.** So a tree looks like this:

```text The tree you're building
apps/vms/
  kustomization.yaml          resources: [rocky1, netpol]
  rocky1/
    kustomization.yaml        resources: [root-dv.yaml, data-dv.yaml, vm.yaml, svc.yaml, ingress.yaml]
    root-dv.yaml  data-dv.yaml  vm.yaml  svc.yaml  ingress.yaml  (nad-libvirt.yaml if you kept Day 4)
  netpol/
    kustomization.yaml        resources: [policies.yaml]
    policies.yaml
```

#### Delete carefully: the data lives in the DataVolumes
`kubectl delete -k apps/vms` deletes **everything** the kustomization lists, including the standalone root and data DataVolumes you set up in week 24 precisely so they'd survive. For a rebuild test, delete the other objects by name and keep the disks. (Deleting disks too is a different test, "can I rebuild from nothing?", which this repo can't pass yet: `root-dv.yaml` clones a PVC that would no longer exist, and `/data` would be lost. Week 30 deals with that.)

#### What still isn't in git
The TLS Secret `rocky1-tls` from Day 3 is deliberately not in git, because it contains a private key. A rebuild needs it re-created by hand. Write it in the procedure as a manual step; week 29 shows how to keep secrets in git safely.

### Do
1. **Write the kustomizations** as in the tree above. `rocky1/kustomization.yaml` already exists from week 24 Day 6: add `svc.yaml` and `ingress.yaml` to it (and `nad-libvirt.yaml` if you kept Day 4). Check they render before applying anything:
   ```bash
   kubectl kustomize apps/vms | grep -E '^kind:' | sort | uniq -c
   ```
   You should see a count per kind, roughly `2 DataVolume`, `1 Ingress`, `4 NetworkPolicy`, `2 Service`, `1 VirtualMachine`. An error like `accumulating resources ... must build at directory: not a valid directory: ... missing kustomization file` means a listed folder has no `kustomization.yaml`.

2. **Check the cluster matches git before you delete anything.**
   ```bash
   kubectl diff -k apps/vms
   ```
   No output means the cluster matches the repo. Output shows the differences in `diff` format (lines with `-` are live, `+` are from git). If you see something only in the cluster, fix the repo first, or the rebuild will lose it.

3. **Delete everything except the disks.** Start a timer when you press Enter on the apply in step 4.
   ```bash
   kubectl -n vms delete vm rocky1
   kubectl -n vms delete svc rocky1-ssh rocky1-web
   kubectl -n vms delete ingress rocky1
   kubectl delete -f apps/vms/netpol/policies.yaml
   kubectl -n vms get vm,vmi,svc,ingress,netpol,dv
   ```
   You should see only the two DataVolumes left (`rocky1-os` and `rocky1-files`, both `Succeeded`), plus `fedora1` and `fedora2` if you kept week 23's VMs. If the data DataVolume disappeared with the VM, it was still a template inside `vm.yaml`: go back to week 24 Day 6 and check `ownerReferences`.

4. **Rebuild from the repo and time it.**
   ```bash
   kubectl apply -k apps/vms
   time kubectl -n vms wait vm rocky1 --for condition=Ready --timeout=10m
   ```
   (The wait is on the VM: the VMI doesn't exist for the first moment after the apply, and `kubectl wait` fails at once on a missing object.) The TLS Secret `rocky1-tls` wasn't deleted in step 3, so the Ingress finds it; after a real loss you'd have to re-create it by hand as on Day 3, which is why it goes in your procedure. You should see every object `created` (the DataVolumes say `unchanged`, because a finished DataVolume isn't imported again) and the wait end with `condition met` after a minute or two.

5. **Test the gate's networking part by name from a normal pod.** The NetworkPolicies are back, so use an admin-labelled pod:
   ```bash
   kubectl -n vms run admin --rm -it --restart=Never --labels=role=admin --image=busybox -- sh -c 'nc -zv -w 3 rocky1-ssh 22'
   kubectl -n kube-system run webcheck --rm -it --restart=Never --image=busybox -- wget -qO- -T 5 http://rocky1-web.vms
   curl -s -H 'Host: rocky1.lab.test' http://<lab-k3s host IP>/
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'ls -l /data; systemctl is-active nginx'
   ```
   Expected: `open` for SSH; the second command **times out**, because it runs in `kube-system` but isn't Traefik, so its packets are dropped (no policy lets it in). Good: the policies came back too. The curl through Traefik prints the `<h1>` page, and `/data` still holds your files from week 24. If `nginx` isn't active, check that the Day 3 additions are in `~/rocky1-userdata.yaml` and that the `rocky1-userdata` Secret was recreated from it (`apps/vms/rocky1/apply.sh` does both steps).

6. **Break/fix: remove a Service and see how it presents.**
   ```bash
   kubectl -n vms delete svc rocky1-web
   kubectl -n vms run admin --rm -it --restart=Never --labels=role=admin --image=busybox -- nslookup rocky1-web
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: rocky1.lab.test' http://<lab-k3s host IP>/
   kubectl apply -k apps/vms
   ```
   Predict the answers before you open the box after step 8.

7. **Write it down.** In `notes/week-25.md`: the rebuild steps, how long step 4 took, and the manual Secret. In `notes/phase-06.md`: a first draft of your gate procedure (delete, apply, test by name, check `/data`).

8. **Commit, push, open a pull request and merge.**
   ```bash
   git add . && git commit -m "notes: week 25 vm networking" && git push -u origin phase-06/week-25-vm-networking
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```
   You should see the PR URL printed, then a merge message, and `main` fast-forwarded with this week's files.

:::details Break/fix answer (try it first)
`nslookup` fails with `NXDOMAIN` (`can't find rocky1-web...`): a Service's DNS name exists only while the Service exists. Traefik answers with an error rather than the page, usually `404` (it drops a route whose Service is missing) or `503`, depending on the Traefik version. Meanwhile the VM is perfectly healthy: `virtctl ssh` still works. A missing Service is a **naming** failure, not a VM failure. `kubectl apply -k apps/vms` brings it back, because it's in git.
:::

### Check yourself

:::details From a fresh apply, how long until rocky1 answers on its Service name?
Your own number from step 4. Typically one to three minutes on lab-k3s: the launcher pod starts, the guest boots, the probe's 60-second initial delay passes, and only then does the endpoint appear.
:::

:::details Which object would you delete to make rocky1 unreachable from pods but still reachable with `virtctl ssh`?
The Service (`rocky1-ssh`), or tighten the NetworkPolicy. `virtctl ssh` goes through the API server, not through the Service or the pod network's ingress path.
:::

:::details Is there anything in the running cluster that isn't in `apps/vms`?
The TLS Secret `rocky1-tls` and the user data Secret `rocky1-userdata` (made from `~/rocky1-userdata.yaml`), both created by hand on purpose. `kubectl diff -k apps/vms` won't show them, because diff only compares what's in the repo. If you kept Multus, its HelmChart is in `clusters/lab-k3s/multus/`, not `apps/vms`.
:::

:::details Why do you delete objects by name instead of running `kubectl delete -k apps/vms`?
The kustomization includes the standalone DataVolumes, so `delete -k` would delete the disks and their data. The test is "recover the VM", not "lose the data".
:::

Docs: kvsvc kvnp kust
