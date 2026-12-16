---
week: 14
phase: 4
title: Simulation
short: Simulation
cluster: lab-kubeadm and lab-k3s
branch: phase-04/week-14-simulation
summary: Work through the Killercoda CKA scenarios, then take your first killer.sh session under exam conditions: one sitting, no notes, docs only. Spend a full day reviewing every task you missed or ran slowly, and write the lessons into `notes/`.
lede: This week you leave your own lab for environments you didn't build: Killercoda's CKA scenarios first, then your first killer.sh simulator session under exam conditions, and a full day reviewing it.
links: kc killer tips
---
Killercoda's CKA scenarios run in the browser on throwaway clusters, so nothing you break matters. Third-party guides describe killer.sh simulator sessions bundled with the exam purchase; check your Linux Foundation account to see what yours includes and how long each session stays open once started.

### This week's plan
- Days 1 to 3: Killercoda scenarios by domain, plus a short set of your own tasks on lab-kubeadm each evening.
- Day 4: warm-up and rules for the simulator.
- Day 5: killer.sh session 1, in one sitting.
- Day 6: a full review day.

## Day 1: Killercoda, workloads and scheduling
Goal: Work through the Killercoda CKA scenarios for workloads and scheduling, and keep your times in a log.

### Learn (10 min)
- A new environment exposes habits that only work on your machine: your aliases, your vimrc, your memory of names. Set up the shell at the start of every scenario, as you will in the exam.
- Treat each scenario like an exam task: read it fully, note the context and namespace, set a budget, verify the result.
- Killercoda's scenario list changes over time. Pick the ones that match today's domain from the CKA collection.

### Do
1. Start the branch and a log file:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-04/week-14-simulation
   printf '| scenario | domain | budget | time | pass | lesson |\n|---|---|---|---|---|---|\n' > notes/killercoda.md
   ```
2. Open the Killercoda CKA collection and do the workload and scheduling scenarios (Deployments, rollouts, ConfigMaps, Secrets, resources, scheduling, taints, DaemonSets, static pods). Type the shell setup at the start of each.
3. Log each scenario in `notes/killercoda.md`: budget (about 6 minutes), your time, pass or fail, and one lesson.
4. Back on lab-kubeadm, do this short set from memory:
   - E1 (4 min) `use-context lab-kubeadm`. Create a static pod `audit-log` on `worker1` running `busybox:stable` with `sleep 3600`.
   - E2 (5 min) `use-context lab-kubeadm`. Make sure no new pods are scheduled on `worker2`, move its existing pods elsewhere, then let it accept pods again.
   - E3 (5 min) `use-context lab-kubeadm`. Create a Deployment `pinned` with 2 replicas that runs only on nodes labelled `disk=ssd` (label `worker1`), and show where the pods landed.
5. Commit: `git add notes drills && git commit -m "drill: killercoda workloads and scheduling"`.

:::details Reference solutions, E1 to E3
```bash
# E1
ssh lab@worker1
sudo grep staticPodPath /var/lib/kubelet/config.yaml      # /etc/kubernetes/manifests
kubectl run audit-log --image=busybox:stable --dry-run=client -o yaml -- sleep 3600 | \
  sudo tee /etc/kubernetes/manifests/audit-log.yaml
exit
k get pod audit-log-worker1
# E2
k drain worker2 --ignore-daemonsets --delete-emptydir-data
k uncordon worker2
# E3
k label node worker1 disk=ssd
k create deploy pinned --image=nginx:stable --replicas=2 $do > pinned.yaml
#   spec.template.spec.nodeSelector: {disk: ssd}
k apply -f pinned.yaml && k get pods -l app=pinned -o wide
```
:::

### Check yourself
- Which Killercoda scenario took longest, and why?
- Where does the kubelet's static pod folder come from, and how did you check it on `worker1`?
- Did you verify every scenario's result before you marked it done?

Docs: kc static drain

## Day 2: Killercoda, cluster architecture and troubleshooting
Goal: Do the Killercoda scenarios for cluster administration and troubleshooting, and one unseen break on your own cluster.

### Learn (10 min)
- Simulated clusters may differ from yours: different node names, different paths, a different CNI. Read paths from the environment (`grep staticPodPath`, `cat` the manifest) instead of assuming yours.
- For upgrade tasks in a simulator, the package manager may be `apt` rather than `dnf`. The kubeadm steps are the same; read the official upgrade page for the right package commands.

### Do
1. Do the Killercoda scenarios for etcd backup and restore, kubeadm upgrades, joining nodes, RBAC, and cluster troubleshooting. Log each in `notes/killercoda.md`.
2. On lab-kubeadm, run `drills/breakfix/break.sh` once and fix the result within 10 minutes. Log it.
3. Short set:
   - E4 (6 min) `use-context lab-kubeadm`. The kubelet on `worker1` uses the wrong cluster DNS address (break it yourself first by editing `clusterDNS`). Fix it so new pods resolve names.
   - E5 (5 min) `use-context lab-kubeadm`. Find which node the `kube-scheduler` leader is running on and write the node name to `/tmp/leader.txt`.
4. Commit: `git add notes drills && git commit -m "drill: killercoda cluster and troubleshooting"`.

:::details Reference solutions, E4 and E5
```bash
# E4
k -n kube-system get svc kube-dns -o jsonpath='{.spec.clusterIP}'
ssh lab@worker1 "sudo sed -i 's/- 10.96.0.99/- 10.96.0.10/' /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet"
# E5
k -n kube-system get lease kube-scheduler -o jsonpath='{.spec.holderIdentity}' | cut -d_ -f1 > /tmp/leader.txt
```
:::

### Check yourself
- What did you have to look up because a simulator differs from your lab?
- Which troubleshooting step do you now do first, every time?

Docs: kc upg etcd dbgc

## Day 3: Killercoda, networking and storage
Goal: Finish the Killercoda CKA scenarios for services, networking and storage, and close the gaps they reveal.

### Learn (10 min)
- Networking scenarios often hide the requirement in the wording: "only from", "on port", "in namespace". Underline those words before you write YAML.
- For storage scenarios, check the StorageClass, binding mode and access mode before you write anything: most "my claim is Pending" answers are there.

### Do
1. Do the Killercoda scenarios for Services, DNS, Ingress, Gateway API, NetworkPolicy, PVs, PVCs and StorageClasses. Log each.
2. Short set:
   - E6 (5 min) `use-context lab-k3s`. Create a Gateway `web-gw` in namespace `gw` using GatewayClass `eg`, listening for HTTP on port 8080 for hostname `*.gw.lab.test`, and allow routes from all namespaces.
   - E7 (6 min) `use-context lab-kubeadm`. Create a StorageClass `slow` with provisioner `nfs.csi.k8s.io` (same parameters as `nfs-csi`), `reclaimPolicy: Retain`, and use it for a 1Gi claim `keep` in `apps`. Delete the claim and show the PV remains.
3. Go through `notes/killercoda.md` and list every scenario that failed or went over budget. That list is the input for day 6.
4. Commit: `git add notes drills && git commit -m "drill: killercoda networking and storage"`.

:::details Reference solutions, E6 and E7
```yaml E6
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata: {name: web-gw, namespace: gw}
spec:
  gatewayClassName: eg
  listeners:
    - name: http
      protocol: HTTP
      port: 8080
      hostname: "*.gw.lab.test"
      allowedRoutes:
        namespaces: {from: All}
```
```yaml E7
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata: {name: slow}
provisioner: nfs.csi.k8s.io
parameters: {server: 192.168.122.1, share: /srv/nfs/kubeadm}
reclaimPolicy: Retain
volumeBindingMode: Immediate
```
:::

### Check yourself
- Which words in a NetworkPolicy task change the YAML most?
- What happens to a `Retain` PV after its claim is deleted, and how would you reuse it?

Docs: kc gw np sc

## Day 4: Rehearse the exam session
Goal: Get the logistics and rules of a simulator session settled so tomorrow is only about the tasks.

### Learn (15 min)
- Read the CKA and CKAD tips page and the candidate handbook in full today. They're the authority on what's allowed, what the environment looks like and how check-in works; anything a third-party guide says comes second.
- In the exam, run the `kubectl config use-context` command given at the top of each task before you do anything else. Do the quick, certain tasks first, flag the long ones, keep troubleshooting out of the last minutes, and verify each result.
- Treat the first session as a measurement, not a verdict. A low first score is common; the review is where the value is.

### Do
1. Read the tips page and the handbook, and write the rules that affect you into `notes/exam-rules.md` (allowed resources, breaks, ID, room, what the terminal provides).
2. Do a 30-minute warm-up of six quick tasks from your drill bank, with the full shell setup at the start, so the routine is fresh.
3. Plan tomorrow: a quiet two-and-a-half-hour slot, the docs bookmarks you're allowed, water, nothing else open.
4. Commit: `git add notes && git commit -m "notes: exam rules and simulator plan"`.

### Check yourself
- What does the candidate handbook say about the resources you may have open?
- What is your order of work for the first ten minutes of a session?

Docs: tips hand cka

## Day 5: killer.sh session 1
Goal: Take your first killer.sh session under exam conditions: one sitting, no notes, docs only. Allow about 2.5 hours.

### Learn (5 min)
- Exam conditions: one sitting, a two-hour timer, only the terminal and the allowed docs, no notes, no pausing to look things up elsewhere.
- Keep a scratch list of flagged task numbers as you go, so you can return to them in the last half hour.

### Do
1. Start the session from your exam account. Set up the shell first.
2. Work through the tasks in your order: certain ones first, flag the long ones, troubleshooting before the final 30 minutes.
3. Verify every result before moving on.
4. When time is up, stop, even mid-task. Note your score and which tasks you didn't reach.
5. Write a raw dump into `notes/killer-1.md` straight away: every task you missed, skipped or ran slowly, while you still remember why. Don't analyse yet.
6. Commit: `git add notes && git commit -m "drill: killer.sh session 1 raw notes"`.

### Check yourself
- How many tasks did you reach, and how many did you flag?
- Did you run the context command for every task?

Docs: killer tips

## Day 6 (weekend): Review every miss
Goal: Turn session 1 into a precise list of weaknesses and fixes, and redo every task you missed. Allow a full day, about 5 hours.

### Learn (10 min)
- Simulator sessions usually stay open for a while after you finish (check your account), so you can redo tasks in the same environment and read the provided solutions.
- Classify each miss: knowledge (didn't know how), speed (knew how, too slow), reading (misread the task), or verification (did it wrong and didn't check). Each needs a different fix.

### Do
1. For each task you missed or ran slowly, redo it in the simulator environment without looking at the solution, then compare with the provided solution.
2. Classify each one in `notes/killer-1.md`: knowledge, speed, reading or verification, plus the one-line fix.
3. For every knowledge gap, read the relevant kubernetes.io page and write a new drill in `drills/exam/` that tests exactly that.
4. For every speed gap, find a faster command or generator and drill it five times.
5. Build your week 15 plan in `notes/week-15-plan.md`: the top ten weaknesses, ordered by exam weight (troubleshooting first).
6. Write `notes/week-14.md`, commit, push, open a pull request with what you learned, and merge it:
   ```bash
   git add . && git commit -m "notes: killer.sh session 1 review and week 15 plan" && git push -u origin phase-04/week-14-simulation
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

### Check yourself
- Which category (knowledge, speed, reading, verification) cost you the most points?
- What are your top three weaknesses, and is each now a drill in `drills/exam/`?
- Which single change would raise your score most in one week?

Docs: killer kdocs tips
