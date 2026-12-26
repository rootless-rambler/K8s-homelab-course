---
week: 12
phase: 3
title: Troubleshooting and the phase 3 gate
short: Troubleshooting
cluster: lab-kubeadm
branch: phase-03/week-12-troubleshooting
summary: Write break/fix scenarios for yourself, or ask a friend to break the cluster, and fix them with `journalctl -u kubelet`, `crictl`, `kubectl describe` and the control plane logs.
lede: Troubleshooting is 30% of the CKA. This week you work through every failure on the course list, build a script that breaks the cluster at random so you can't prepare, and finish by passing the phase 3 gate without notes.
links: dbgc dbgpod dbgsvc crictl
---
Six sessions, Days 1 to 6. Troubleshooting is 30% of the CKA, and it's the skill you'll use most in real life. Each session breaks one layer of lab-kubeadm on purpose and fixes it from the symptoms. **Resist reading the cause before you've looked for it yourself**: the skill you're building is the search, not the answer. Day 6 is the phase 3 gate.

Each day has the usual shape: **Learn** (read it first), **Do** (break, observe, fix, with what you should see), **Check yourself**. Expected output was written from how the tools behave, not captured from a real run, so wording may differ slightly in your versions; the *kind* of message is what matters.

### Scenarios to cover
- A node stuck `NotReady`; a stopped kubelet or container runtime.
- A typo in a static pod manifest.
- Broken cluster DNS; a Service with the wrong selector.
- A NetworkPolicy that blocks too much; a pod that cannot be scheduled.

### This week's git habit
- Work on the branch `phase-03/week-12-troubleshooting`.
- Every scenario becomes a drill: the break and symptoms in `drills/breakfix/NN-name.md`, the fix in `drills/solutions/breakfix/NN-name.md`. Commit at the end of each day.
- Day 6 merges the branch and tags `phase-03-complete`.

## Day 1: A method, and nodes that go NotReady
Goal: A fixed troubleshooting order you can run without thinking, applied to dead kubelets and runtimes.

:::note
**Outside reading needed today: none.**
:::

### Learn (25 min)

#### The problem: guessing is slow
When something breaks, the tempting thing is to guess ("it's probably DNS") and poke at random. Sometimes that works. Under exam pressure, or on a fault you've never seen, it wastes most of your time. Good troubleshooters aren't people who know every answer; they're people who follow the same order every time, so the fault has nowhere to hide.

#### The doctor's method
A good doctor doesn't start with surgery. They go from cheap, broad questions to expensive, narrow ones:
1. **Look at the patient**: what's the visible state? → `kubectl get`
2. **Ask what happened**: what does the patient report? → `kubectl describe` and the **Events** at the bottom
3. **Run tests**: what do the organs say? → `kubectl logs` (the component's or app's own words)
4. **X-ray**: look inside the body directly → on the node: `systemctl`, `journalctl`, `crictl`

```text The troubleshooting funnel (from the outside in)
kubectl get ...            what STATE is it in?            (NotReady, Pending, CrashLoopBackOff...)
   ▼
kubectl describe ...       what does the CLUSTER say?      (Conditions, Events: the "why")
   ▼
kubectl logs ...           what does the COMPONENT say?    (its own error messages)
   ▼
on the node                what does the MACHINE say?      systemctl status, journalctl -u, crictl
```

Each layer is slower to reach than the last, so you only go down when the layer above doesn't answer. And each layer usually *points* at the next: an event says "back-off restarting container", so you read that container's logs.

#### What NotReady means
Every kubelet reports to the API server regularly: "I'm alive" (a heartbeat) and a list of **conditions**: is it Ready, is memory, disk or process-count pressure building up. A node is `NotReady` for one of two reasons:
- **The kubelet stopped reporting at all** (it's stopped, crashed, or the network to the API server is cut). After the grace period, the node-lifecycle controller marks it `Unknown` with the message `Kubelet stopped posting node status`.
- **The kubelet is reporting, and saying something is wrong**: the container runtime is down, the network plug-in isn't ready, and so on. Then `Ready` is `False` with a message saying what.

Telling those two apart is the first fork in the road: `kubectl describe node` shows the Conditions table with each message and the time of the last heartbeat.

#### On the node: the kubelet is just a systemd service
On a kubeadm node, the kubelet isn't a pod. It's a normal Linux service, so the tools are the normal Linux ones:
- `systemctl status kubelet`: running or not, and the last few log lines.
- `journalctl -u kubelet`: its full log. Add `--since "5 min ago"` or `-n 50` to keep it short, and `--no-pager` to print straight out.
- If the kubelet complains about the runtime: `systemctl status containerd` and `sudo crictl info`.
- The kubelet's settings are in `/var/lib/kubelet/config.yaml`, plus extra flags in `/var/lib/kubelet/kubeadm-flags.env`.

#### When you can't SSH: `kubectl debug node`
`kubectl debug node/NAME -it --image=busybox:stable` starts a helper pod on that node that shares the node's process and network view, with the node's whole filesystem mounted at `/host`. So `cat /host/var/lib/kubelet/config.yaml` reads the node's file without SSH. It needs a working kubelet on the node to start the pod, so it's for *reading* a node that's still up, not for rescuing a dead one.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Funnel | The fixed order: state, events, logs, node |
| Node condition | A status line the kubelet reports: Ready, MemoryPressure, DiskPressure, PIDPressure |
| Heartbeat | The kubelet's regular "I'm alive" update |
| `journalctl -u` | Read the log of one systemd service |
| PLEG | The kubelet's "pod lifecycle event generator", which checks containers via the runtime; "PLEG is not healthy" usually means the runtime isn't answering |
| `kubectl debug node` | Start a helper pod on a node with its filesystem at `/host` |

### Do

1. **Start the branch and write the funnel down.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-03/week-12-troubleshooting
   mkdir -p drills/breakfix drills/solutions/breakfix
   kubectl config use-context lab-kubeadm
   ```
   Open `notes/troubleshooting.md` and write the four funnel steps with the commands for each, *from memory*, then check against Learn. You'll recite it all week.

2. **Scenario: a stopped kubelet.** Break it, then diagnose only from the outside first:
   ```bash
   ssh lab@worker1 'sudo systemctl stop kubelet'
   kubectl get nodes -w
   ```
   You should see `worker1` stay `Ready` for a while, then turn `NotReady` after roughly 40 to 50 seconds. Press `Ctrl+C`, then:
   ```bash
   kubectl describe node worker1 | sed -n '/Conditions/,/Addresses/p'
   ```
   You should see something like:
   ```text Expected output, roughly
   Conditions:
     Type             Status    LastHeartbeatTime    Reason              Message
     ----             ------    -----------------    ------              -------
     MemoryPressure   Unknown   ...                  NodeStatusUnknown   Kubelet stopped posting node status.
     DiskPressure     Unknown   ...                  NodeStatusUnknown   Kubelet stopped posting node status.
     PIDPressure      Unknown   ...                  NodeStatusUnknown   Kubelet stopped posting node status.
     Ready            Unknown   ...                  NodeStatusUnknown   Kubelet stopped posting node status.
   ```
   How to read it: `Unknown` everywhere plus "stopped posting" means the kubelet went silent. The cluster can't tell why, so go to the node:
   ```bash
   ssh lab@worker1 'systemctl status kubelet --no-pager | head -5'
   ```
   You should see `Active: inactive (dead)`. The fix is:
   ```bash
   ssh lab@worker1 'sudo systemctl enable --now kubelet'
   ```
   Within half a minute the node is `Ready`.

3. **Scenario: a stopped container runtime.** Stop `containerd` on `worker2` and compare with step 2:
   ```bash
   ssh lab@worker2 'sudo systemctl stop containerd'
   sleep 60; kubectl get nodes
   kubectl describe node worker2 | sed -n '/Conditions/,/Addresses/p'
   ssh lab@worker2 'sudo journalctl -u kubelet --since "2 min ago" --no-pager | tail -15'
   ```
   You should see `worker2` `NotReady`, but this time `Ready` is **`False`** (not `Unknown`) with a message along the lines of `container runtime is down` or `PLEG is not healthy`, because the kubelet is alive and reporting the problem. The kubelet log is full of errors about connecting to `/run/containerd/containerd.sock` (`connection refused` or `no such file`). The running pods probably keep serving: stopping the containerd service leaves its per-container helper processes running. The fix is:
   ```bash
   ssh lab@worker2 'sudo systemctl start containerd'
   ```
   The kubelet recovers by itself within a minute (if not, restart it with `sudo systemctl restart kubelet` on that node).

4. **Scenario: a kubelet that won't start.** On `worker1`, point `clientCAFile` at a file that doesn't exist:
   ```bash
   ssh lab@worker1
   sudo cp /var/lib/kubelet/config.yaml /root/kubelet-config.bak
   sudo sed -i 's#clientCAFile: .*#clientCAFile: /etc/kubernetes/pki/nope.crt#' /var/lib/kubelet/config.yaml
   sudo systemctl restart kubelet
   sleep 15; systemctl status kubelet --no-pager | head -5
   sudo journalctl -u kubelet -n 20 --no-pager | grep -i -E 'error|fail' | tail -3
   ```
   (You are now in a shell on `worker1`; the next block continues there.) You should see `Active: activating (auto-restart)` (systemd restarting it every few seconds) and a log line naming the file, something like `unable to load client CA file /etc/kubernetes/pki/nope.crt: open /etc/kubernetes/pki/nope.crt: no such file or directory`. What this teaches: a crash-looping kubelet always says why in `journalctl`, usually in the last error before it exits. Fix it by editing the file back to `clientCAFile: /etc/kubernetes/pki/ca.crt` (use the backup only to compare), then restart, check, and leave the node:
   ```bash
   sudo sed -i 's#clientCAFile: .*#clientCAFile: /etc/kubernetes/pki/ca.crt#' /var/lib/kubelet/config.yaml
   sudo systemctl restart kubelet
   systemctl status kubelet --no-pager | head -5
   exit
   ```
   The status line should say `active (running)`.

5. **Read a node's files without SSH.**
   ```bash
   kubectl debug node/worker2 -it --image=busybox:stable -- head /host/var/lib/kubelet/config.yaml
   kubectl get pods | grep node-debugger
   kubectl delete pod $(kubectl get pods -o name | grep node-debugger)
   ```
   You should see the first lines of worker2's kubelet config (`apiVersion: kubelet.config.k8s.io/v1beta1` ...), then the helper pod `node-debugger-worker2-xxxxx` in `Completed`, which you delete. These helper pods are left behind every time; always clean them up.

6. **Write the drills and commit.** For each of the three scenarios write `drills/breakfix/NN-name.md` (how to break it, what you see) and `drills/solutions/breakfix/NN-name.md` (the tell-tale and the fix). Then:
   ```bash
   git add drills notes && git commit -m "drill: node NotReady scenarios"
   ```

:::details Stuck? Reference fixes for the node scenarios
```bash
# stopped kubelet
ssh lab@worker1 'sudo systemctl enable --now kubelet'
# stopped runtime
ssh lab@worker2 'sudo systemctl start containerd && sudo systemctl restart kubelet'
# bad clientCAFile
ssh lab@worker1 "sudo sed -i 's#clientCAFile: .*#clientCAFile: /etc/kubernetes/pki/ca.crt#' /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet"
```
The tell-tales: a stopped kubelet shows `Unknown` and `Kubelet stopped posting node status`; a stopped runtime shows `Ready False` with a runtime or PLEG message, because the kubelet still reports; a bad config file shows up as an explicit `no such file` line in `journalctl -u kubelet`.
:::

### Check yourself

:::details A node is `NotReady`. What are your first three commands, in order?
`kubectl get nodes` (which one, since when), `kubectl describe node NAME` (the Conditions: Unknown or False, and the message), then on the node `systemctl status kubelet` (and `journalctl -u kubelet` if it's not running cleanly).
:::

:::details How does a stopped containerd look different from a stopped kubelet in `kubectl describe node`?
Stopped kubelet: conditions are `Unknown`, "Kubelet stopped posting node status". Stopped containerd: the kubelet still reports, so `Ready` is `False` with a message about the container runtime or PLEG.
:::

:::details Where does the kubelet read its configuration from on a kubeadm node?
`/var/lib/kubelet/config.yaml`, plus extra flags from `/var/lib/kubelet/kubeadm-flags.env`, and its credentials from `/etc/kubernetes/kubelet.conf`.
:::

:::details Why not jump straight to SSH on every problem?
The cheap layers (state, events) often answer in seconds and tell you *which* node and component to look at. SSH is the slowest step, and in many setups (including some exam tasks) you may not have it.
:::

### Extra reading (optional)
- [Troubleshooting clusters](https://kubernetes.io/docs/tasks/debug/debug-cluster/#worker-nodes) and [debugging a node with kubectl debug](https://kubernetes.io/docs/tasks/debug/debug-cluster/kubectl-node-debug/).

Docs: dbgc nodes kdebug

## Day 2: Broken control plane components
Goal: Fix a control plane that you can't reach with `kubectl`, using only the node, `crictl` and logs.

:::note
**Outside reading needed today: none.**
:::

### Learn (20 min)

#### The problem: the tool you'd use to look is the thing that's broken
Normally you investigate with `kubectl`. But `kubectl` only talks to the API server. If the API server is the broken part, `kubectl` just says `connection refused` and tells you nothing more. You need tools that work *underneath* Kubernetes, on the node itself.

#### Static pods: the control plane is four files
You saw in week 8 that kubeadm runs the API server, controller manager, scheduler and etcd as **static pods**: YAML files in `/etc/kubernetes/manifests/` that the kubelet runs directly, without asking the API server. Picture the manifests folder as a recipe box and the kubelet as a cook who checks the box every few seconds. Change a recipe and the cook throws away the dish and makes it again from the new recipe. Put a mistake in the recipe and the cook either can't read it at all, or makes a dish that immediately falls apart.

Those two kinds of mistake leave their evidence in **different places**, and knowing which is half the battle:

| The mistake | What happens | Where the error is |
|---|---|---|
| The file isn't valid YAML (bad indent, missing colon) | The kubelet can't read the recipe, so it doesn't create a container at all | The **kubelet's log**: `journalctl -u kubelet` |
| Valid YAML, bad content (unknown flag, wrong path, wrong address) | The container starts, the program reads its flags, complains, and exits; the kubelet restarts it again and again | The **container's log**: `crictl ps -a`, then `crictl logs` |

```text Where to look when kubectl says "connection refused"
sudo crictl ps -a --name kube-apiserver        is there a container? Running, or Exited with a rising ATTEMPT count?
sudo crictl logs <container-id>                if it exists: the program's own last words
sudo journalctl -u kubelet --since "5 min ago" if there's NO container: why the kubelet couldn't create it
/var/log/pods/  and  /var/log/containers/       the same container logs as files, kept after the container is gone
```

#### The quiet failures: scheduler and controller manager
A dead API server is loud: everything stops. The other two components fail quietly, and their symptoms are worth memorising:
- **Scheduler down**: new pods stay `Pending` forever, and `kubectl describe pod` shows **no events at all**. Normally a Pending pod always has a `FailedScheduling` event explaining why; *no* event means nobody even tried.
- **Controller manager down**: you can create a Deployment, but no ReplicaSet appears, so no pods. Nothing reconciles: scaling does nothing, deleted pods aren't replaced. The cluster "accepts your orders and ignores them".

#### HA hides faults
With three control planes behind HAProxy, breaking one API server changes nothing you can see from the host: HAProxy sends you to the other two. The scheduler and controller manager use **leader election** (only one of the three copies works at a time; the others wait), so breaking one copy just makes another take over. To practise the single-node experience you either talk to one node directly (`kubectl --server=https://cp1:6443`) or break the component on all three nodes.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Static pod | A pod the kubelet runs from a file in `/etc/kubernetes/manifests/` |
| Mirror pod | The read-only copy of a static pod that the kubelet shows in the API |
| `crictl ps -a` | List containers on this node, including exited ones |
| ATTEMPT | crictl's restart counter for a container in a pod |
| Leader election | Only one copy of a component is active; the others take over if it stops |

### Do
Before each scenario, make a backup so you can compare (not to restore: fix by editing). Each break is on `cp1` unless it says otherwise.

1. **Scenario: a flag typo in the API server.**
   ```bash
   ssh lab@cp1
   sudo cp /etc/kubernetes/manifests/kube-apiserver.yaml /root/apiserver.bak
   sudo sed -i 's/--secure-port=6443/--secure-prot=6443/' /etc/kubernetes/manifests/kube-apiserver.yaml
   sleep 30
   ```
   In a second terminal on the host, ask `cp1`'s API server directly; keep this terminal for the host-side checks today:
   ```bash
   kubectl --server=https://cp1:6443 get nodes
   ```
   You should see `The connection to the server cp1:6443 was refused - did you specify the right host or port?` (Plain `kubectl get nodes` would still work through HAProxy; that's the HA hiding from Learn.) Back in the `cp1` shell, the node-level tools:
   ```bash
   sudo crictl ps -a --name kube-apiserver
   sudo crictl logs $(sudo crictl ps -a --name kube-apiserver -q | head -1) 2>&1 | tail -5
   ```
   You should see the container `Exited` with an ATTEMPT count that rises each time you look, and in its log something like `Error: unknown flag: --secure-prot`. Valid YAML, bad content: the container's log has it. Fix it by editing the manifest, correcting the flag back to `--secure-port=6443`, and saving:
   ```bash
   sudo vi /etc/kubernetes/manifests/kube-apiserver.yaml
   ```
   Within a minute this should show the container `Running`:
   ```bash
   sudo crictl ps --name kube-apiserver
   ```
   and the host's `kubectl --server=https://cp1:6443 get nodes` works again. You never restart anything: saving the file is enough.

2. **Scenario: a YAML error in the same file.** Break the indentation of one line, for example by removing the leading spaces of the `- --secure-port=6443` line in `vi`. Save, wait 30 seconds, then:
   ```bash
   sudo crictl ps -a --name kube-apiserver
   sudo journalctl -u kubelet --since "2 min ago" --no-pager | grep -i -E 'apiserver|manifest' | tail -5
   ```
   You should see no new API server container being created (the old one is stopped), and in the kubelet log a line roughly like `Could not process manifest file ... path="/etc/kubernetes/manifests/kube-apiserver.yaml" err="...error converting YAML to JSON: yaml: line 18: ..."`. The kubelet couldn't read the recipe, so there's no container to ask; its own log is the only witness. Fix the indentation and watch the container return. To see what differs from your backup:
   ```bash
   sudo diff /root/apiserver.bak /etc/kubernetes/manifests/kube-apiserver.yaml
   ```

3. **Scenario: the wrong etcd address.** Change `--etcd-servers=https://127.0.0.1:2379` to port `2380` (etcd's *peer* port, used between etcd members, not by clients):
   ```bash
   sudo sed -i 's#--etcd-servers=https://127.0.0.1:2379#--etcd-servers=https://127.0.0.1:2380#' /etc/kubernetes/manifests/kube-apiserver.yaml
   sleep 60
   sudo crictl logs $(sudo crictl ps -a --name kube-apiserver -q | head -1) 2>&1 | grep -i -E 'etcd|2380' | tail -5
   ```
   You should see repeated connection errors that mention `127.0.0.1:2380` (the exact text varies: transport errors, handshake failures, or a final `context deadline exceeded`). The API server waits for etcd for a while before giving up, so this one is slower to show. Fix the port back to 2379 and check the container stays `Running`.

4. **Scenario: a broken scheduler, on all three control planes.** From the host terminal, breaking all three so leader election can't hide it:
   ```bash
   for h in cp1 cp2 cp3; do ssh lab@$h "sudo sed -i 's#--kubeconfig=/etc/kubernetes/scheduler.conf#--kubeconfig=/etc/kubernetes/nope.conf#' /etc/kubernetes/manifests/kube-scheduler.yaml"; done
   sleep 60
   kubectl create deploy sched-test --image=nginx:stable
   kubectl get pods -l app=sched-test
   kubectl describe pod -l app=sched-test | sed -n '/Events/,$p'
   ```
   You should see the pod `Pending` and `Events: <none>`. That empty events list is the clue: no `FailedScheduling` means no scheduler looked at it. Then:
   ```bash
   kubectl -n kube-system get pods -l component=kube-scheduler
   kubectl -n kube-system logs kube-scheduler-cp1 | tail -3
   ```
   You should see all three in `CrashLoopBackOff` (or `Error`), and a log line saying `/etc/kubernetes/nope.conf` doesn't exist (`no such file or directory`). Only the `--kubeconfig` flag changed; the file that's actually mounted into the container is still `scheduler.conf`. Note that `kubectl logs` works here, because the API server is fine. Fix it on all three (the same `sed` with the two paths swapped, shown in the reference box below), and the Pending pod is scheduled within seconds.

5. **Scenario: a broken controller manager, on all three.** Same idea:
   ```bash
   for h in cp1 cp2 cp3; do ssh lab@$h "sudo sed -i 's#--kubeconfig=/etc/kubernetes/controller-manager.conf#--kubeconfig=/etc/kubernetes/nope.conf#' /etc/kubernetes/manifests/kube-controller-manager.yaml"; done
   sleep 60
   kubectl create deploy cm-test --image=nginx:stable
   kubectl get deploy cm-test; kubectl get rs -l app=cm-test; kubectl get pods -l app=cm-test
   ```
   You should see the Deployment with `READY 0/1`, and `No resources found` for both ReplicaSets and pods. The Deployment was stored, but the controller that turns Deployments into ReplicaSets isn't running. Find the failing pods with:
   ```bash
   kubectl -n kube-system get pods -l component=kube-controller-manager
   ```
   Fix all three (reference box below), and watch the ReplicaSet and pod appear. Clean up, and `exit` from any node shell you still have open:
   ```bash
   kubectl delete deploy sched-test cm-test
   ```

6. **Write the five drills and commit.**
   ```bash
   git add drills && git commit -m "drill: control plane break/fix scenarios"
   ```

:::details Stuck? Reference fixes for the control plane scenarios
```bash
# flag typo
sudo vi /etc/kubernetes/manifests/kube-apiserver.yaml           # --secure-port=6443
# YAML error: the parse error is in the kubelet log; fix the indent, the kubelet retries by itself
sudo journalctl -u kubelet --since "5 min ago" --no-pager | tail -5
# wrong etcd address
sudo grep etcd-servers /etc/kubernetes/manifests/kube-apiserver.yaml     # https://127.0.0.1:2379
# scheduler or controller manager (do all three nodes)
for h in cp1 cp2 cp3; do ssh lab@$h "sudo sed -i 's#--kubeconfig=/etc/kubernetes/nope.conf#--kubeconfig=/etc/kubernetes/scheduler.conf#' /etc/kubernetes/manifests/kube-scheduler.yaml"; done
for h in cp1 cp2 cp3; do ssh lab@$h "sudo sed -i 's#--kubeconfig=/etc/kubernetes/nope.conf#--kubeconfig=/etc/kubernetes/controller-manager.conf#' /etc/kubernetes/manifests/kube-controller-manager.yaml"; done
kubectl -n kube-system get pods -l 'component in (kube-scheduler,kube-controller-manager)'
```
Remember a manifest edit restarts the pod by itself; you don't run anything afterwards.
:::

### Check yourself

:::details `kubectl` gets "connection refused". Which three node-level places do you look?
`sudo crictl ps -a` (is there an API server container, and is it exiting?), `sudo crictl logs` on it (its error), and `sudo journalctl -u kubelet` (why the kubelet couldn't create it). `/var/log/pods/` has the same container logs as files.
:::

:::details What's the difference in symptoms between a YAML error and a bad flag in a static pod manifest?
YAML error: no container is created, and the parse error is in the kubelet's log. Bad flag: the container starts and exits repeatedly, and the error is in the container's log (`crictl logs`).
:::

:::details A Deployment exists but has no ReplicaSet. Which component do you check?
The controller manager: `kubectl -n kube-system get pods -l component=kube-controller-manager` and its logs.
:::

:::details A pod is Pending with no events at all. What does that tell you?
No scheduler has looked at it. A running scheduler that can't place a pod always records a `FailedScheduling` event. Check the kube-scheduler pods.
:::

### Extra reading (optional)
- [Troubleshooting control plane nodes](https://kubernetes.io/docs/tasks/debug/debug-cluster/#control-plane-nodes) and [debugging nodes with crictl](https://kubernetes.io/docs/tasks/debug/debug-cluster/crictl/).

Docs: dbgc static crictl

## Day 3: DNS and Services
Goal: Diagnose name resolution and Service routing failures layer by layer.

:::note
**Outside reading needed today: none.** Week 5 taught Services and CoreDNS; today breaks them.
:::

### Learn (20 min)

#### The problem: "it can't connect" could be five different things
When a client pod can't reach `http://shop`, the fault could be in any link of a chain. Checking links at random wastes time. Checking them in order, starting at the client's end, finds it in a few commands.

#### The chain, as a phone call
Calling a shop by name is a good picture:
1. **Look up the number** in the phone book. The phone book is CoreDNS; the number is the Service's ClusterIP. *Fails if* CoreDNS is down, broken, or unreachable, or the pod is looking in the wrong phone book.
2. **The switchboard** (kube-proxy's rules on every node) forwards calls for that number to one of the shop's actual desks. The list of desks is the Service's **endpoints**, built from pods that match the **selector** and are **Ready**. *Fails if* the list is empty.
3. **The desk extension**: the call goes to the pod's IP on the `targetPort`. *Fails if* nobody answers on that port.
4. **Someone picks up**: the app itself. *Fails if* the app is broken.

```text Diagnose in this order, from the client's side
name ──▶ ClusterIP ──▶ endpoints (selector + Ready) ──▶ pod IP:targetPort ──▶ app
 │            │                 │                               │
nslookup   get svc     get endpointslices              curl/wget the pod IP directly
```

#### Always test from a pod
The node's own `/etc/resolv.conf` points at your LAN's DNS, not CoreDNS, so a lookup from the node proves nothing about the cluster. A throwaway pod uses exactly what your apps use:

```bash
kubectl run t --rm -it --image=busybox:stable --restart=Never -- nslookup kubernetes.default
```

`--rm -it --restart=Never` means: run one pod, attach to it, and delete it when the command finishes. A healthy answer names the server `10.96.0.10` (the `kube-dns` Service) and resolves `kubernetes.default.svc.cluster.local` to `10.96.0.1`.

#### When DNS itself is broken
CoreDNS is a Deployment in `kube-system` (pods labelled `k8s-app=kube-dns`), behind a Service that's still called `kube-dns` for historical reasons, configured by a ConfigMap called `coredns` that holds the **Corefile**. So DNS can break at the pods (none running, crash-looping), at the Service (wrong selector, so no endpoints), at the Corefile (a typo stops CoreDNS starting), or at the client (the kubelet tells new pods to use the wrong DNS server address, from its `clusterDNS` setting).

```yaml Service, annotated (the parts that break)
apiVersion: v1
kind: Service
metadata:
  name: shop
spec:
  selector:
    app: shop            # which pods are endpoints: must match the pods' labels exactly
  ports:
    - port: 80           # the port clients call on the ClusterIP
      targetPort: 80     # the port the CONTAINER listens on; wrong here = "connection refused"
```

#### Two clues that split the problem in half
- **Endpoints empty** → the selector doesn't match, or no matching pod is Ready. The fault is in labels or readiness.
- **Endpoints present but connections refused** → traffic reaches the pods on the wrong port. The fault is `targetPort` (or the app isn't listening).

#### Words you just met

| Word | Plain meaning |
|---|---|
| CoreDNS | The cluster's DNS server (the phone book) |
| Corefile | CoreDNS's configuration, in the `coredns` ConfigMap |
| `kube-dns` Service | CoreDNS's Service, at `10.96.0.10` on lab-kubeadm |
| Endpoints / EndpointSlice | The live list of pod IPs and ports behind a Service |
| `clusterDNS` | The kubelet setting that tells new pods which DNS server to use |

### Do
Leave a terminal ready to run the test pod; you'll use it after every break.

1. **Scenario: CoreDNS has no replicas.**
   ```bash
   kubectl -n kube-system scale deploy coredns --replicas=0
   kubectl run t --rm -it --image=busybox:stable --restart=Never -- nslookup kubernetes.default
   ```
   You should see, after a pause, `;; connection timed out; no servers could be reached`. Now follow the chain:
   ```bash
   kubectl -n kube-system get pods -l k8s-app=kube-dns
   kubectl -n kube-system get deploy coredns
   ```
   You should see no pods, and `0/0` for the Deployment. The fix is:
   ```bash
   kubectl -n kube-system scale deploy coredns --replicas=2
   ```
   Then repeat the test; you should see `Name: kubernetes.default.svc.cluster.local` and `Address: 10.96.0.1`.

2. **Scenario: a broken Corefile.**
   ```bash
   kubectl -n kube-system edit cm coredns
   ```
   Change the word `forward` to `forwrd`, save and quit. Then restart CoreDNS so it rereads the file:
   ```bash
   kubectl -n kube-system rollout restart deploy coredns
   sleep 30; kubectl -n kube-system get pods -l k8s-app=kube-dns
   kubectl -n kube-system logs -l k8s-app=kube-dns --tail=5
   ```
   You should see new pods in `CrashLoopBackOff` (one old pod may still be `Running`, because the rollout won't remove more until new ones are Ready), and a log line like `/etc/coredns/Corefile:N - Error during parsing: Unknown directive 'forwrd'`. If `logs` shows nothing useful because a pod just restarted, add `--previous` to read the last crashed attempt. Fix the word with `kubectl -n kube-system edit cm coredns` again; the crashing pods pick up the fixed file on their next restart, or you can force it:
   ```bash
   kubectl -n kube-system rollout restart deploy coredns
   ```

3. **Scenario: the `kube-dns` Service selects nothing.**
   ```bash
   kubectl -n kube-system patch svc kube-dns -p '{"spec":{"selector":{"k8s-app":"kube-dnss"}}}'
   kubectl run t --rm -it --image=busybox:stable --restart=Never -- nslookup kubernetes.default
   kubectl -n kube-system get pods -l k8s-app=kube-dns
   kubectl -n kube-system get endpointslices -l kubernetes.io/service-name=kube-dns
   ```
   You should see the lookup fail, yet CoreDNS pods `Running` and healthy. The EndpointSlice is the clue: no addresses (the ENDPOINTS column shows `<unset>` or nothing). Empty endpoints means a selector problem. This shows the typo:
   ```bash
   kubectl -n kube-system get svc kube-dns -o yaml | grep -A2 selector
   ```
   The fix is to patch it back:
   ```bash
   kubectl -n kube-system patch svc kube-dns -p '{"spec":{"selector":{"k8s-app":"kube-dns"}}}'
   ```

4. **Scenario: an app Service with the wrong selector.** Build a small app, then break it:
   ```bash
   kubectl create deploy shop --image=nginx:stable --replicas=2
   kubectl expose deploy shop --port=80
   kubectl patch svc shop -p '{"spec":{"selector":{"app":"shopp"}}}'
   kubectl run t --rm -it --image=busybox:stable --restart=Never -- wget -qO- -T 3 http://shop
   ```
   You should see `wget: can't connect to remote host (10.x.y.z): Connection refused` (or a timeout). The name resolved (an IP appears in the error), so DNS is fine; move along the chain:
   ```bash
   kubectl get endpointslices -l kubernetes.io/service-name=shop
   kubectl get pods --show-labels
   ```
   The EndpointSlice has no addresses, and the pods are labelled `app=shop`. Fix the selector, then re-run the `wget` test; you should see the nginx welcome page HTML:
   ```bash
   kubectl patch svc shop -p '{"spec":{"selector":{"app":"shop"}}}'
   ```

5. **Scenario: the wrong `targetPort`.**
   ```bash
   kubectl patch svc shop -p '{"spec":{"ports":[{"port":80,"targetPort":8080}]}}'
   kubectl get endpointslices -l kubernetes.io/service-name=shop
   kubectl run t --rm -it --image=busybox:stable --restart=Never -- wget -qO- -T 3 http://shop
   ```
   You should see endpoints present, but with port `8080`, and the request `Connection refused`. Prove where the problem is by calling one pod directly on both ports (get a pod IP first with `kubectl get pods -l app=shop -o wide`, then put it in place of `POD_IP`):
   ```bash
   kubectl run t --rm -it --image=busybox:stable --restart=Never -- sh -c 'wget -qO- -T 3 http://POD_IP:80 | head -3; wget -qO- -T 3 http://POD_IP:8080'
   ```
   Port 80 answers with HTML; 8080 is refused. Fix it by patching `targetPort` back to `80`:
   ```bash
   kubectl patch svc shop -p '{"spec":{"ports":[{"port":80,"targetPort":80}]}}'
   ```

6. **Scenario: one node hands out the wrong DNS server.**
   ```bash
   ssh lab@worker2 "grep -A1 clusterDNS /var/lib/kubelet/config.yaml"
   ssh lab@worker2 "sudo sed -i 's/10.96.0.10/10.96.0.99/' /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet"
   for n in worker1 worker2; do kubectl run dns-$n --image=busybox:stable --restart=Never --overrides="{\"apiVersion\":\"v1\",\"spec\":{\"nodeName\":\"$n\"}}" -- sleep 600; done
   sleep 10
   for n in worker1 worker2; do echo "== $n"; kubectl exec dns-$n -- cat /etc/resolv.conf; kubectl exec dns-$n -- nslookup kubernetes.default 2>&1 | tail -2; done
   ```
   The first command shows the real value (`- 10.96.0.10`). After the break you should see `nameserver 10.96.0.10` and a good lookup on `worker1`, but `nameserver 10.96.0.99` and a timeout on `worker2`. Only *new* pods on that one node break, which makes this fault feel random until you compare `resolv.conf`. Fix: run the same `sed` reversed and restart the kubelet (the second line of the reference box below), then delete the two test pods:
   ```bash
   kubectl delete pod dns-worker1 dns-worker2
   ```
   Pods created on `worker2` during the break keep the bad setting until they're recreated.

7. **Write the drills and commit.** Keep the `shop` Deployment and Service: Days 4 and 5 use them.
   ```bash
   git add drills && git commit -m "drill: dns and service break/fix scenarios"
   ```

:::details Stuck? Reference fixes for DNS and Service scenarios
```bash
kubectl -n kube-system scale deploy coredns --replicas=2
kubectl -n kube-system edit cm coredns                      # fix the plugin name, then
kubectl -n kube-system rollout restart deploy coredns
kubectl -n kube-system patch svc kube-dns -p '{"spec":{"selector":{"k8s-app":"kube-dns"}}}'
kubectl get endpointslices -l kubernetes.io/service-name=shop
kubectl patch svc shop -p '{"spec":{"selector":{"app":"shop"}}}'
kubectl patch svc shop -p '{"spec":{"ports":[{"port":80,"targetPort":80}]}}'
ssh lab@worker2 "sudo sed -i 's/10.96.0.99/10.96.0.10/' /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet"
```
Take the real `kube-dns` address from `kubectl -n kube-system get svc kube-dns`. Empty endpoints mean a selector (or readiness) problem; endpoints with refused connections mean a port problem.
:::

### Check yourself

:::details DNS lookups fail but CoreDNS pods are Running. What two things do you check next?
The `kube-dns` Service's endpoints (does its selector match the CoreDNS pods?) and the failing pod's `/etc/resolv.conf` (is it pointing at the `kube-dns` ClusterIP, which comes from the kubelet's `clusterDNS`?). CoreDNS logs are worth a look too.
:::

:::details A Service has endpoints but connections are refused. What's the likely cause?
The wrong `targetPort`: traffic reaches the pods on a port nothing listens on. Test by calling a pod IP directly on the expected port.
:::

:::details Why test DNS from a pod rather than from the node?
The node uses its own resolver (your LAN's DNS), not CoreDNS. Only a pod uses the cluster DNS path your apps use.
:::

:::details A Service has no endpoints, and its selector matches the pods' labels. What else empties the list?
The pods aren't Ready (a failing readiness probe, or still starting). Only Ready pods are added as endpoints.
:::

### Extra reading (optional)
- [Debugging DNS resolution](https://kubernetes.io/docs/tasks/administer-cluster/dns-debugging-resolution/) and [Debug Services](https://kubernetes.io/docs/tasks/debug/debug-application/debug-service/) are the official ordered checklists.

Docs: dnsdebug dbgsvc dns

## Day 4: Policies and scheduling failures
Goal: Find traffic blocked by NetworkPolicy and pods blocked by the scheduler, quickly and without guessing.

:::note
**Outside reading needed today: none.** Week 5 taught NetworkPolicy and week 4 taught scheduling; this page recaps what you need.
:::

### Learn (20 min)

#### Two silent blockers
Yesterday's faults made noise: timeouts, refused connections, crash loops. Today's two are quieter. A **NetworkPolicy** silently drops packets, so connections just hang. The **scheduler** quietly leaves a pod `Pending`. Both are easy to find once you know the one place each writes down its reasons.

#### NetworkPolicy: a guest list at the door
By default every pod can talk to every pod. The moment a NetworkPolicy **selects** a pod, that pod switches to "guest list only" for the direction(s) the policy covers (`Ingress` = incoming, `Egress` = outgoing): only traffic some policy *allows* gets through. Like RBAC, policies only allow and they add up; there's no deny rule. A "default deny" is simply a policy that selects every pod and allows nothing.

```yaml default-deny.yaml, annotated
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny
  namespace: shop
spec:
  podSelector: {}                # {} = every pod in this namespace
  policyTypes: [Ingress, Egress] # both directions are now guest-list-only, and the list is empty
```

The trap almost everyone falls into: **egress deny also blocks DNS**. A pod that can't reach CoreDNS can't turn `backend` into an IP, so the error says `bad address` and looks like a DNS fault, not a policy fault. Any namespace with egress deny needs a DNS allow rule.

And a connection needs permission at **both ends**: egress from the client's side and ingress at the server's side, if policies select either. So when traffic between two pods fails, read the policies in *both* namespaces.

```yaml allow-dns-egress.yaml, annotated
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: allow-dns-egress, namespace: shop}
spec:
  podSelector: {}                      # applies to every pod in shop
  policyTypes: [Egress]
  egress:
    - to:
        - namespaceSelector:           # pods in the namespace named kube-system...
            matchLabels: {kubernetes.io/metadata.name: kube-system}
          podSelector:                 # ...AND labelled k8s-app=kube-dns (same list item = AND)
            matchLabels: {k8s-app: kube-dns}
      ports: [{protocol: UDP, port: 53}, {protocol: TCP, port: 53}]   # DNS uses both
```

Every namespace automatically carries the label `kubernetes.io/metadata.name: <its name>`, which is why that selector works without you labelling `kube-system`.

#### The scheduler always explains itself
When a running scheduler can't place a pod, it records a `FailedScheduling` event, and the message sums up every node:

```text Reading a FailedScheduling message
0/5 nodes are available: 2 node(s) didn't match Pod's node affinity/selector,
                         3 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }.
                         preemption: 0/5 nodes are available: 5 Preemption is not helpful for scheduling.
 │                       └─ grouped reasons: how many nodes were rejected for each
 └─ total nodes, and how many passed
```

One subtlety that matters for diagnosis: for each node the scheduler stops at the **first** check that fails. So a pod with three problems may only show one or two of them; fix those and re-read the event, and the next reason appears. Some problems are checked before any node, such as a PVC that can't be bound (`pod has unbound immediate PersistentVolumeClaims`), so they hide everything else until fixed.

Remember yesterday's clue: **no** event at all means no scheduler is running (Day 2).

#### Pods are mostly read-only
You can't edit a Pending pod's `nodeSelector` or resource requests; most of a pod's spec is fixed once created. So you fix the pod by editing its YAML and recreating it, or you fix the *cluster* to suit the pod (label a node, uncordon a node, create the missing StorageClass). For a Deployment, edit the Deployment and it replaces the pods for you.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Default deny | A policy selecting all pods and allowing nothing, in one or both directions |
| Ingress / Egress | Traffic coming into / going out of the selected pods |
| namespaceSelector | Picks source or destination namespaces by their labels |
| FailedScheduling | The event the scheduler writes when no node fits |
| Unbound PVC | A claim with no volume yet; pods using it can't be scheduled |

### Do

1. **Set up a small two-tier app in `shop`.**
   ```bash
   kubectl create ns shop
   kubectl -n shop create deploy backend --image=nginx:stable
   kubectl -n shop expose deploy backend --port=80
   kubectl -n shop run frontend --image=busybox:stable -l app=frontend -- sh -c 'while true; do wget -qO- -T 2 http://backend >/dev/null && echo OK || echo FAIL; sleep 3; done'
   sleep 15; kubectl -n shop logs frontend --tail=3
   ```
   You should see `OK` lines: the frontend reaches the backend every three seconds. Keep this running in a second terminal so you can watch the effect of every change (stop it with `Ctrl+C` at the end):
   ```bash
   kubectl -n shop logs -f frontend
   ```

2. **Scenario: a policy that blocks too much.** Type `default-deny.yaml` from Learn into `drills/breakfix/shop/` (create the folder) and apply it:
   ```bash
   mkdir -p drills/breakfix/shop
   kubectl apply -f drills/breakfix/shop/default-deny.yaml
   ```
   The log turns to `FAIL`. Diagnose as if you hadn't done it:
   ```bash
   kubectl -n shop exec frontend -- wget -qO- -T 2 http://backend
   kubectl get networkpolicy -A
   kubectl -n shop describe networkpolicy default-deny
   ```
   You should see `wget: bad address 'backend'`: a DNS-looking error. The policy list shows `default-deny` in `shop`, and `describe` says it selects all pods, allows no ingress and no egress. Now add the **minimum** back, one policy at a time, re-testing after each:
   - Apply `allow-dns-egress.yaml` from Learn. The error changes to a timeout (`download timed out`): DNS works, the connection itself is still blocked. The changed error is your proof of progress.
   - Allow the frontend to send to the backend, and the backend to receive from the frontend (reference below). The log goes back to `OK`.

3. **Scenario: the wrong namespace label.** A client in another namespace, allowed by a namespace label that was never applied:
   ```bash
   kubectl create ns clients
   kubectl -n clients run c --image=busybox:stable -- sleep 3600
   ```
   Write and apply a policy in `shop` that allows ingress to `app=backend` on port 80 from namespaces labelled `team=web` (reference below). Test it from the other namespace; it times out:
   ```bash
   kubectl -n clients exec c -- wget -qO- -T 2 http://backend.shop
   ```
   Compare the two sides:
   ```bash
   kubectl -n shop describe networkpolicy allow-from-web | grep -A3 'Allowing ingress'
   kubectl get ns clients --show-labels
   ```
   You should see the policy wants `team=web` and the namespace only has `kubernetes.io/metadata.name=clients`. Fix it by adding the label, then repeat the `wget` test; it now returns the nginx page:
   ```bash
   kubectl label ns clients team=web
   ```
   Lesson: a policy is only as good as the labels it points at.

4. **Scenario: unschedulable for three reasons at once.** Save as `drills/breakfix/greedy.yaml` and apply:
   ```yaml greedy.yaml
   apiVersion: v1
   kind: PersistentVolumeClaim
   metadata: {name: greedy-data}
   spec:
     storageClassName: nope              # problem 1: no such StorageClass
     accessModes: [ReadWriteOnce]
     resources: {requests: {storage: 1Gi}}
   ---
   apiVersion: v1
   kind: Pod
   metadata: {name: greedy}
   spec:
     nodeSelector: {disktype: ssd}       # problem 2: no node has this label
     containers:
       - name: c
         image: nginx:stable
         resources: {requests: {cpu: "64"}}   # problem 3: no node has 64 CPUs
         volumeMounts: [{name: d, mountPath: /data}]
     volumes: [{name: d, persistentVolumeClaim: {claimName: greedy-data}}]
   ```
   ```bash
   kubectl apply -f drills/breakfix/greedy.yaml
   kubectl describe pod greedy | sed -n '/Events/,$p'
   ```
   You should see only the volume reason, something like `0/5 nodes are available: pod has unbound immediate PersistentVolumeClaims` (or a message naming the missing StorageClass `nope`). `kubectl get pvc greedy-data` shows it `Pending`, and its events say the class doesn't exist. Work through the reasons one at a time:
   - **Problem 1, the PVC.** Its class can't be changed, so delete both objects, remove the `storageClassName: nope` line from the file (the default `nfs-csi` applies), and apply again:
     ```bash
     kubectl delete -f drills/breakfix/greedy.yaml
     kubectl apply -f drills/breakfix/greedy.yaml
     ```
     Re-read the event: now `2 node(s) didn't match Pod's node affinity/selector, 3 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }`.
   - **Problem 2, the label.** Fix the *cluster* this time, by labelling a node:
     ```bash
     kubectl label node worker1 disktype=ssd
     ```
     The scheduler retries by itself. Re-read the event: now `1 Insufficient cpu` appears for `worker1`.
   - **Problem 3, the CPU request.** Change `"64"` to `"100m"` in the file, then delete and re-apply as above. The pod runs on `worker1`.

   Clean up the pod, PVC and label:
   ```bash
   kubectl delete -f drills/breakfix/greedy.yaml
   kubectl label node worker1 disktype-
   ```

5. **Scenario: cordoned nodes.**
   ```bash
   kubectl cordon worker1 worker2
   kubectl scale deploy shop --replicas=4
   kubectl get pods -l app=shop
   kubectl describe pod $(kubectl get pods -l app=shop --field-selector=status.phase=Pending -o name | head -1) | sed -n '/Events/,$p'
   ```
   You should see two new pods `Pending` with `2 node(s) were unschedulable, 3 node(s) had untolerated taint ...`. "Unschedulable" means cordoned; `kubectl get nodes` shows `SchedulingDisabled`. Fix it, then scale back to 2:
   ```bash
   kubectl uncordon worker1 worker2
   kubectl scale deploy shop --replicas=2
   ```

6. **Scenario: three ways an app fails.**
   ```bash
   kubectl run badimage --image=nginx:no-such-tag
   kubectl run crasher --image=busybox:stable -- sh -c 'echo starting; exit 1'
   kubectl run badprobe --image=nginx:stable --overrides='{"apiVersion":"v1","spec":{"containers":[{"name":"badprobe","image":"nginx:stable","livenessProbe":{"httpGet":{"path":"/","port":8080},"periodSeconds":5}}]}}'
   sleep 60; kubectl get pods badimage crasher badprobe
   ```
   You should see roughly `ImagePullBackOff`, `CrashLoopBackOff` and `Running` with a growing RESTARTS count (it may flash `CrashLoopBackOff` between restarts). One command explains each:
   ```bash
   kubectl describe pod badimage
   kubectl logs crasher --previous
   kubectl describe pod badprobe
   ```
   The first shows Events saying the image tag wasn't found. The second prints `starting`, the last words of the crashed container (`describe pod crasher` shows `Exit Code: 1`). The third shows `Liveness probe failed: ... connect: connection refused` and `Container badprobe failed liveness probe, will be restarted`.

   Clean up the pods, the `clients` namespace and the policies in `shop`:
   ```bash
   kubectl delete pod badimage crasher badprobe
   kubectl delete ns clients
   kubectl -n shop delete networkpolicy --all
   ```

7. **Write the drills and commit.**
   ```bash
   git add drills && git commit -m "drill: policy and scheduling break/fix scenarios"
   ```

:::details Stuck? Reference policies for steps 2 and 3
```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: frontend-to-backend, namespace: shop}
spec:
  podSelector: {matchLabels: {app: frontend}}
  policyTypes: [Egress]
  egress:
    - to: [{podSelector: {matchLabels: {app: backend}}}]
      ports: [{protocol: TCP, port: 80}]
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: backend-from-frontend, namespace: shop}
spec:
  podSelector: {matchLabels: {app: backend}}
  policyTypes: [Ingress]
  ingress:
    - from: [{podSelector: {matchLabels: {app: frontend}}}]
      ports: [{protocol: TCP, port: 80}]
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: allow-from-web, namespace: shop}
spec:
  podSelector: {matchLabels: {app: backend}}
  policyTypes: [Ingress]
  ingress:
    - from: [{namespaceSelector: {matchLabels: {team: web}}}]
      ports: [{protocol: TCP, port: 80}]
```
```bash
kubectl label ns clients team=web                   # when the policy allows namespaces labelled team=web
kubectl describe pod POD | sed -n '/Events/,$p'     # read every reason in "0/N nodes are available"
kubectl uncordon worker1 worker2
kubectl logs POD --previous                         # a crashed container's last output
```
:::

### Check yourself

:::details Traffic fails after someone adds a policy. Which two namespaces' policies do you read?
The client's namespace (does an egress policy select the client?) and the server's namespace (does an ingress policy select the server?). The connection needs to be allowed at both ends.
:::

:::details A pod event says "0/5 nodes are available" with several different reasons. How do you work through them?
Fix one reason at a time, starting with the ones that apply to your target nodes (ignore the control-plane taint if the pod is meant for workers), and re-read the event after each fix, because the scheduler reports only the first failure per node and new reasons can appear.
:::

:::details How do you see the logs of a container that already crashed?
`kubectl logs POD --previous` (add `-c CONTAINER` if the pod has several).
:::

:::details After a default deny, the client says "bad address". Is DNS broken?
Probably not: the egress deny blocks the client from reaching CoreDNS. Add a DNS egress rule and the error should change to a timeout or success.
:::

### Extra reading (optional)
- [Network policies: default policies](https://kubernetes.io/docs/concepts/services-networking/network-policies/#default-policies) and [Debug Pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/).

Docs: np dbgpod assign

## Day 5: A random break script
Goal: A script that breaks lab-kubeadm in one of many ways you can't predict, so the gate tests diagnosis rather than memory.

:::note
**Outside reading needed today: none.**
:::

### Learn (10 min)

#### The problem: you can't surprise yourself
Every fault this week, you broke yourself, so you knew the answer before you looked. The gate asks you to fix three faults you *haven't* seen, and real outages never announce their cause. A friend who breaks the cluster while you're out of the room is the best trainer. If you don't have one, a script that picks a break at random, from a list longer than you can remember, is the next best thing.

Analogy: flashcards. Going through them in the same order teaches you the order, not the answers. Shuffling them is what makes you actually recall.

#### How the script works
A bash **function** is a named block of commands you can run later by name. The script defines one function per break (`b01`, `b02`, ...), then uses bash's built-in `$RANDOM` (a new random number each time you read it) to pick one, writes down which one in a file you promise not to read, and runs it.

```bash drills/breakfix/break.sh, annotated skeleton
#!/bin/bash
# usage: drills/breakfix/break.sh     breaks ONE random thing; records which in ~/.lastbreak
set -euo pipefail
N=12                                              # how many breaks exist; raise it as you add more
b01() { ssh lab@worker1 'sudo systemctl stop kubelet'; }
b02() { ssh lab@worker2 'sudo systemctl stop containerd'; }
b03() { kubectl -n kube-system scale deploy coredns --replicas=0; }
# ... one line per break, up to b12
n=$(printf '%02d' $(( RANDOM % N + 1 )))          # RANDOM % 12 is 0..11, +1 is 1..12; printf pads to "07"
echo "b$n $(date)" >> ~/.lastbreak                # the answer, for afterwards only
"b$n"                                             # run the function whose name is b07, say
echo "Something is broken. Start the clock."
```

Each break needs a matching **restore note**, kept in a separate file (`drills/solutions/breakfix/restore.md`) that you open only after you've fixed it, or if you're truly stuck. If you open it early, log that honestly in `notes/mistakes.md`: it tells you which layer to practise.

#### A baseline that shows you something broke
A break you can't see is no use. So you'll run a small "watcher" pod that calls the `shop` Service every five seconds and prints `OK` or `FAIL` with the time. Not every break makes it fail (a stopped kubelet on one worker doesn't stop the app), which is realistic: sometimes the first symptom is a `NotReady` node or a Pending pod, not a broken app. So your first move after every break is the same broad look, plus the watcher's log:

```bash
kubectl get nodes
kubectl get pods -A | grep -v Running
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Function (bash) | A named group of commands: `name() { commands; }` |
| `$RANDOM` | A bash variable that gives a new random number from 0 to 32767 each time |
| `%` | Remainder after division; `RANDOM % 12` is always 0 to 11 |
| Restore note | The one-line fix for a break, kept out of sight |

### Do

1. **Set up the baseline app** in `default` (the `shop` Deployment and Service from Day 3 should still exist; recreate them if not):
   ```bash
   kubectl get deploy,svc shop || { kubectl create deploy shop --image=nginx:stable --replicas=2; kubectl expose deploy shop --port=80; }
   kubectl run watcher --image=busybox:stable -- sh -c 'while true; do wget -qO- -T 2 http://shop >/dev/null && echo "$(date +%T) OK" || echo "$(date +%T) FAIL"; sleep 5; done'
   sleep 15; kubectl logs watcher --tail=3
   ```
   You should see three `OK` lines with times. During drills, keep this running in a second terminal:
   ```bash
   kubectl logs -f watcher
   ```

2. **Write the script with at least 12 breaks.** Start from the annotated skeleton and add one function per scenario type from this week: the three node faults (Day 1), a static pod fault on all control planes (Day 2), the DNS and Service faults (Day 3), and the policy and scheduling faults (Day 4). Write each function's restore line into `drills/solutions/breakfix/restore.md` *at the same time*; that's when you know the fix. Then:
   ```bash
   chmod +x drills/breakfix/break.sh
   bash -n drills/breakfix/break.sh && echo "syntax OK"
   ```
   `bash -n` checks the script's syntax without running anything. You should see `syntax OK`. If you get stuck writing the list, the reference below has twelve.

3. **Run it three times.** For each round: run the script, start a timer, find and fix the fault using the Day 1 funnel, stop the timer, and only then read the answer:
   ```bash
   drills/breakfix/break.sh
   ```
   After you have fixed it, check whether you were right:
   ```bash
   tail -1 ~/.lastbreak
   ```
   Before the next round, confirm the cluster is fully healthy (all nodes `Ready`, no pods stuck, watcher `OK`); a leftover fault makes the next round confusing:
   ```bash
   kubectl get nodes
   kubectl get pods -A | grep -v -E 'Running|Completed'
   ```
   Write each time, the break, and the first command that pointed at it in `notes/week-12.md`. If you had no idea where to start for one, write that down too: it's the most useful line of the day.

4. **Commit.** `~/.lastbreak` is in your home directory, not the repo, so it stays out of git:
   ```bash
   git add drills notes && git commit -m "drill: random break script"
   ```

:::details Stuck? Reference break functions (try writing your own first)
```bash
b01() { ssh lab@worker1 'sudo systemctl stop kubelet'; }
b02() { ssh lab@worker2 'sudo systemctl stop containerd'; }
b03() { kubectl -n kube-system scale deploy coredns --replicas=0; }
b04() { kubectl -n default patch svc shop -p '{"spec":{"selector":{"app":"shopp"}}}'; }
b05() { ssh lab@worker1 "sudo sed -i 's#clientCAFile: .*#clientCAFile: /etc/kubernetes/pki/nope.crt#' /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet"; }
b06() { for h in cp1 cp2 cp3; do ssh lab@$h "sudo sed -i 's#--kubeconfig=/etc/kubernetes/scheduler.conf#--kubeconfig=/etc/kubernetes/nope.conf#' /etc/kubernetes/manifests/kube-scheduler.yaml"; done; kubectl rollout restart deploy shop; }
b07() { kubectl patch svc shop -p '{"spec":{"ports":[{"port":80,"targetPort":8080}]}}'; }
b08() { kubectl apply -f - <<'EOF'
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: lockdown, namespace: default}
spec: {podSelector: {}, policyTypes: [Ingress, Egress]}
EOF
}
b09() { kubectl cordon worker1 worker2; kubectl rollout restart deploy shop; }
b10() { kubectl taint nodes worker1 worker2 lab=broken:NoSchedule; kubectl rollout restart deploy shop; }
b11() { kubectl -n kube-system get cm coredns -o yaml | sed 's/forward /forwrd /' | kubectl apply -f -; kubectl -n kube-system rollout restart deploy coredns; }
b12() { kubectl -n kube-system patch svc kube-dns -p '{"spec":{"selector":{"k8s-app":"kube-dnss"}}}'; }
```
The `rollout restart` in b06, b09 and b10 makes new pods that need scheduling, so the fault has a visible symptom. b10 uses `NoSchedule`, not `NoExecute`, so it doesn't evict CoreDNS and turn into a different fault.
:::

:::details Stuck? Reference restore notes (drills/solutions/breakfix/restore.md)
```text
b01 ssh lab@worker1 'sudo systemctl enable --now kubelet'
b02 ssh lab@worker2 'sudo systemctl start containerd'
b03 kubectl -n kube-system scale deploy coredns --replicas=2
b04 kubectl patch svc shop -p '{"spec":{"selector":{"app":"shop"}}}'
b05 fix clientCAFile in /var/lib/kubelet/config.yaml to /etc/kubernetes/pki/ca.crt, restart kubelet
b06 on cp1, cp2, cp3: put --kubeconfig=/etc/kubernetes/scheduler.conf back in kube-scheduler.yaml
b07 kubectl patch svc shop -p '{"spec":{"ports":[{"port":80,"targetPort":80}]}}'
b08 kubectl delete networkpolicy lockdown
b09 kubectl uncordon worker1 worker2
b10 kubectl taint nodes worker1 worker2 lab=broken:NoSchedule-
b11 kubectl -n kube-system edit cm coredns (forwrd → forward), then rollout restart deploy coredns
b12 kubectl -n kube-system patch svc kube-dns -p '{"spec":{"selector":{"k8s-app":"kube-dns"}}}'
```
Never open this file before a drill; open it only if you are truly stuck, and log that in `notes/mistakes.md`.
:::

### Check yourself

:::details Which break took longest to find, and which layer was it in?
Your own answer, from `notes/week-12.md`. Whichever layer it was (node, control plane, DNS, Service, policy, scheduling) is your practice target for week 13.
:::

:::details Did your method from Day 1 lead you there, or did you guess?
Your own answer. If you guessed right, ask yourself which funnel step would have found it anyway; a guess that works today won't on a fault you've never seen.
:::

:::details Why does the script record its choice in a file instead of printing it?
So you can't see the answer while diagnosing, but can check afterwards whether you found the real cause or just made the symptom go away.
:::

Docs: dbgc dbgsvc dbgpod

## Day 6 (weekend): The phase 3 gate
Goal: Build a fresh cluster from the VMs, upgrade it one minor version, take and restore an etcd backup, and fix three scenarios you haven't seen before, with no notes. Then commit and tag `phase-03-complete`. Allow about 4 hours.

:::note
**Outside reading needed today: none.** "No notes" is the rule for the gate: you may use your `infra/` scripts, your runbooks in `infra/upgrade/`, and kubernetes.io, as in the exam. Not `notes/`, not this site's week pages.
:::

### Learn (10 min)

#### What the gate checks, and why "no notes"
A gate is the end-of-phase test that says "you can really do this, not just follow along". The phase 3 gate has four parts, all of which you've practised:

| Part | What it proves | Practised in |
|---|---|---|
| Build | lab-kubeadm comes from code, in one command | Week 8 Day 6, week 9 Day 6, week 10 Day 6 |
| Back up and restore | You can take etcd back in time and prove it | Week 9 Day 2, week 10 Day 6 |
| Upgrade | One minor, node by node, an app stays up | Week 10 Days 1 to 3 and 6 |
| Three unseen faults | Your troubleshooting method works on surprises | This week |

Why your scripts are allowed but your notes aren't: the scripts *are* the product of this phase. If a step only exists in your notes, it isn't automated or understood yet. The gate's job is to find those steps.

#### The order for today
Build at the old minor with one control plane, restore, then upgrade (restore before upgrade, for the reason in week 10 Day 6), then rebuild the normal HA cluster at the new minor, and run the three unseen faults on it. The break script from Day 5 was written for the three-control-plane cluster, so it runs last.

#### How to run it
Set a timer for each part and write the time down. Every time you reach for something you're not allowed (even in your head: "what was that flag?"), make a tally mark. Those marks are the real result of the gate, more than the times.

### Do

1. **Build fresh at the old minor.** Destroy lab-kubeadm, clear its kubeconfig entries, point `cp.lab` at `cp1`, and build with one control plane, as in week 10 Day 6:
   ```bash
   cd ~/k8s-lab
   for v in lb1:10 cp1:11 cp2:12 cp3:13 worker1:21 worker2:22; do infra/destroy-vm.sh ${v%%:*} ${v##*:}; done
   kubectl config delete-context lab-kubeadm; kubectl config delete-user kubernetes-admin; kubectl config delete-cluster kubernetes
   K8S_MINOR=v1.36 HA=0 infra/build-lab-kubeadm.sh
   ```
   Merge the kubeconfig and run `infra/verify.sh`. You should see three nodes `Ready` on v1.36.

2. **Back up and restore.** Create a marker, take a snapshot (four TLS flags typed out), create a second marker, restore the snapshot on `cp1`, and prove the second marker is gone while the first remains.

3. **Upgrade one minor**, with `keepup` (4 replicas) and its PDB (`minAvailable: 3`) running throughout: `cp1` with `kubeadm upgrade apply`, then each worker with `infra/upgrade/upgrade-node.sh`. Prove it with these two commands: all nodes should be v1.37, and `keepup` should never go below 3 available (keep a `watch` running on the second one):
   ```bash
   kubectl get nodes
   kubectl get deploy keepup
   ```

4. **Rebuild the normal cluster**: HA at the new minor, with the `nfs-csi` default StorageClass from week 11 Day 5, ready for Istio in phase 5. The build command is:
   ```bash
   K8S_MINOR=v1.37 HA=1 infra/build-lab-kubeadm.sh
   ```
   Point `cp.lab` back at `lb1` first, clear the old kubeconfig entries again, merge the new one and run `infra/verify.sh`. The script's add-ons stage restores the rest: `etcdctl`, `etcdutl` and the backup timer on `cp1` (week 9), and the NFS CSI driver with the `nfs-csi` StorageClass (week 11 Day 5). Check that they're back:
   ```bash
   kubectl get storageclass
   ssh lab@cp1 'etcdutl version; systemctl list-timers etcd-backup.timer'
   ```
   You should see `nfs-csi (default)`, an etcdutl version and the timer with a `NEXT` run time. Anything missing is a script gap: add it to the script, not just the cluster.

5. **Three unseen faults.** Have a friend break the cluster three times, or set up the `shop` app and watcher (Day 5 step 1) and run `drills/breakfix/break.sh` three times. If you've already seen every break in the script, add three new ones first (ideas: a wrong `--service-cluster-ip-range` on one API server, a `ResourceQuota` of zero pods in `default`, a kube-proxy DaemonSet with a bad image). Fix each with the funnel, no notes. Record each diagnosis time, and only then check `~/.lastbreak`.

6. **Write up, commit, push, merge and tag.** `notes/week-12.md`: the three diagnosis times and what led you to each. `notes/phase-03.md`: what you can now do, all the gate times, your tally marks, and the gaps. Then:
   ```bash
   git add . && git commit -m "notes: phase 3 gate" && git push -u origin phase-03/week-12-troubleshooting
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   git tag -a phase-03-complete -m "Phase 3 gate: build, upgrade, restore and three unseen fixes"
   git push origin phase-03-complete
   git tag -n | tail -3
   ```
   A **tag** is a permanent name for one commit; `-a` makes an annotated tag with a message. You should see `phase-03-complete` listed with its message, and it appears under Tags on GitHub after the push.

:::details Worked answer: what each part should look like
- **Build**: `infra/build-lab-kubeadm.sh` runs unattended to the end and `infra/verify.sh` is green. If you had to type anything in the middle, or reinstall anything afterwards apart from merging the kubeconfig, that's a script gap to fix.
- **Backup**: `etcdctl snapshot save` with `--endpoints`, `--cacert`, `--cert` and `--key`; `etcdutl snapshot status -w table` shows a hash and key count; the restore goes to a *new* data directory, the `etcd-data` `hostPath` points at it, the API server is stopped during the swap; the second marker is gone afterwards.
- **Upgrade**: repo file first, kubeadm, `plan`, `apply` on `cp1` only, `upgrade node` on the workers, drain before each kubelet upgrade and uncordon after; `kubeadm upgrade plan` shows nothing left to do; `keepup` never dropped below 3.
- **Faults**: each found by going state, events, logs, node, with a recorded time.
- **Repo**: scripts committed, no kubeconfig or key in git (the output of `git log --stat` doesn't show any), `phase-03-complete` tag pushed.
:::

:::details Worked answer: the funnel, applied to an unknown fault
- **1, state.** Is a node down, is anything not running? Also read the watcher log: is the app failing?
   ```bash
   kubectl get nodes
   kubectl get pods -A | grep -v -E 'Running|Completed'
   ```
- **2, events.** Describe the odd one out (node Conditions, pod Events, ReplicaSet events if a Deployment has no pods), and list recent events:
   ```bash
   kubectl describe pod POD
   kubectl get events -A --sort-by=.lastTimestamp | tail
   ```
- **3, logs.** Read the failing component's logs (`--previous` for crashes):
   ```bash
   kubectl logs POD --previous
   ```
- **4, node.** If `kubectl` itself fails, or a node is the suspect, SSH in:
   ```bash
   systemctl status kubelet containerd
   journalctl -u kubelet --since "5 min ago" --no-pager | tail -20
   sudo crictl ps -a
   sudo crictl logs CONTAINER_ID
   ```

For an app that fails while everything looks Running: follow the Service chain from Day 3 (name, ClusterIP, endpoints, targetPort), then policies (Day 4).
:::

### Check yourself

:::details Could you do the whole gate again tomorrow, from the repo, on a new host?
It should be yes. If any part needed something only you know, write it into `infra/` or a runbook now, while you remember.
:::

:::details Which troubleshooting layer is still slowest for you, and how will you drill it in week 13?
Your own answer, from your diagnosis times. Add two new breaks for that layer to `break.sh`.
:::

:::details Is everything you built this phase in `infra/`, with no secrets committed?
Check with the command below. Only scripts, manifests and templates should be listed, no credentials.
```bash
git ls-files | grep -i -E 'kubeconfig|\.key$|\.conf$'
```
:::

Docs: kinit upg etcd dbgc
