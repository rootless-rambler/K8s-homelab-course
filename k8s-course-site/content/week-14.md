---
week: 14
phase: 4
title: Simulation
short: Simulation
cluster: lab-kubeadm and lab-k3s
branch: phase-04/week-14-simulation
summary: Run three scenario rounds on freshly rebuilt lab-k3s and lab-kubeadm clusters, then take your first killer.sh session under exam conditions: one sitting, no notes, docs only. Spend a full day reviewing every task you missed or ran slowly, and write the lessons into `notes/`.
lede: This week you leave the cluster you know. You rebuild your own labs so nothing is left over from earlier work, run unseen-style scenario rounds on them, then take your first killer.sh simulator session under exam conditions and spend a full day reviewing it.
links: killer tips
---
Scenario rounds this week run on lab-kubeadm and lab-k3s that you rebuild from your own repo, so you meet each task without the state and habits of earlier weeks. The Linux Foundation says an exam registration includes two killer.sh simulator attempts, each open for 36 hours from activation; check your own account, because not every exam-only registration includes the simulator.

### This week's plan
- Days 1 to 3: scenario rounds by domain on freshly rebuilt clusters, using your own `drills/` bank reworded so the tasks are unfamiliar, plus a short extra set each evening.
- Day 4: warm-up and rules for the simulator.
- Day 5: killer.sh session 1, in one sitting.
- Day 6: a full review day.

## Day 1: Scenario round, workloads and scheduling
Goal: Work through a round of reworded workload and scheduling scenarios on freshly rebuilt clusters, and keep your times in a log.

### Learn (10 min)
- A fresh cluster exposes habits that only work with leftovers: namespaces you already made, labels you already set, aliases from an old shell. Set up the shell at the start of every scenario, as you will in the exam.
- Treat each scenario like an exam task: read it fully, note the context and namespace, set a budget, verify the result.
- Unfamiliar wording is the point. Rewording your own drills (new names, numbers and namespaces) tests whether you learned the technique or the task.
- **How to learn this:**
  - **Anchor:** A scenario you didn't write is a test of method. Rebuilding the cluster means you start without hidden state.
  - **Inspect or break:** Rebuild lab-kubeadm with `infra/build-lab-kubeadm.sh` and meet each scenario cold. Note which habits only worked because of leftovers.
  - **Recall check:** Without notes, set up the shell and run the context command for each scenario.
  - **Log it:** Log every scenario's time and lesson in `notes/scenarios.md`.
  - **Next:** Day 2 runs the same round for cluster architecture and troubleshooting.
- **Read more:** [Static pods](https://kubernetes.io/docs/tasks/configure-pod-container/static-pod/); [Assigning pods to nodes](https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/)

### Do
1. Start the branch and a log file:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-04/week-14-simulation
   printf '| scenario | domain | budget | time | pass | lesson |\n|---|---|---|---|---|---|\n' > notes/scenarios.md
   ```
2. Rebuild both clusters so you start clean: `infra/build-lab-kubeadm.sh` for lab-kubeadm (HA mode), and recreate lab-k3s from its scripts in the repo. Check with `infra/verify.sh` and `kubectl --context lab-k3s get nodes`.
3. Pick six workload and scheduling tasks from your `drills/` bank (Deployments, rollouts, ConfigMaps, Secrets, resources, scheduling, taints, DaemonSets, static pods). Reword each in `drills/exam/week-14-workloads.md` with new names, numbers and namespaces, and give each a budget of about 6 minutes. Do them with the shell setup typed fresh each time.
4. Log each in `notes/scenarios.md`: budget, your time, pass or fail, and one lesson.
5. Back on lab-kubeadm, do this short set from memory:
   - E1 (4 min) `use-context lab-kubeadm`. Create a static pod `audit-log` on `worker1` running `busybox:stable` with `sleep 3600`.
   - E2 (5 min) `use-context lab-kubeadm`. Make sure no new pods are scheduled on `worker2`, move its existing pods elsewhere, then let it accept pods again.
   - E3 (5 min) `use-context lab-kubeadm`. Create a Deployment `pinned` with 2 replicas that runs only on nodes labelled `disk=ssd` (label `worker1`), and show where the pods landed.
6. Break it on purpose: label `worker1` `disk=ssd` after creating `pinned`, then remove the label and scale the Deployment up. Read the `FailedScheduling` event and say which part of the pod spec caused it.
7. Save your solutions to `drills/solutions/exam/week-14-workloads.md` and commit: `git add notes drills && git commit -m "drill: week 14 scenario round, workloads and scheduling"`.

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
# break: with the label removed, new pods stay Pending; the event says
#   "0/3 nodes are available: ... node(s) didn't match Pod's node affinity/selector"
```
:::

### Check yourself
- Which scenario took longest, and why?
- Where does the kubelet's static pod folder come from, and how did you check it on `worker1`?
- Did you verify every scenario's result before you marked it done?

Docs: static drain assign

## Day 2: Scenario round, cluster architecture and troubleshooting
Goal: Do reworded cluster administration and troubleshooting scenarios, and one unseen break on your own cluster.

### Learn (10 min)
- Another cluster may differ from yours: different node names, different paths, a different CNI. Read paths from the environment (`grep staticPodPath`, `cat` the manifest) instead of assuming yours.
- For upgrade tasks the package manager on an exam host may be `apt` rather than `dnf`. The kubeadm steps are the same; the official upgrade page gives the package commands for both.
- **How to learn this:**
  - **Anchor:** Environments differ: paths, package managers, node names. Read the environment, don't assume your own.
  - **Inspect or break:** Run `break.sh` on the fresh cluster and fix it within ten minutes. Use `grep` on the kubelet config and manifests instead of remembering paths.
  - **Recall check:** Recite the first three commands for any unknown fault.
  - **Log it:** Log what you had to look up in `notes/scenarios.md`.
  - **Next:** Day 3 finishes the round with networking and storage.
- **Read more:** [Upgrading kubeadm clusters](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-upgrade/); [Troubleshooting clusters](https://kubernetes.io/docs/tasks/debug/debug-cluster/)

### Do
1. Reword six cluster architecture and troubleshooting tasks from your `drills/` bank (etcd backup and restore, kubeadm upgrade steps, joining a node, RBAC, a CSR user, a node fault) into `drills/exam/week-14-cluster.md`, with budgets of 6 to 8 minutes. Do them and log each in `notes/scenarios.md`.
2. On lab-kubeadm, run `drills/breakfix/break.sh` once, without looking at which function ran, and fix the result within 10 minutes. Log it.
3. Short set:
   - E4 (6 min) `use-context lab-kubeadm`. The kubelet on `worker1` uses the wrong cluster DNS address (break it yourself first by editing `clusterDNS`). Fix it so new pods resolve names.
   - E5 (5 min) `use-context lab-kubeadm`. Find which node the `kube-scheduler` leader is running on and write the node name to `/tmp/leader.txt`.
4. Break it on purpose: in E5, write the file from the Lease holder without trimming the suffix, and note why the node name needs `cut`.
5. Save solutions to `drills/solutions/exam/week-14-cluster.md` and commit: `git add notes drills && git commit -m "drill: week 14 scenario round, cluster and troubleshooting"`.

:::details Reference solutions, E4 and E5
```bash
# E4
k -n kube-system get svc kube-dns -o jsonpath='{.spec.clusterIP}'
ssh lab@worker1 "sudo sed -i 's/- 10.96.0.99/- 10.96.0.10/' /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet"
# E5: the holder identity looks like "cp2_<uuid>"
k -n kube-system get lease kube-scheduler -o jsonpath='{.spec.holderIdentity}' | cut -d_ -f1 > /tmp/leader.txt
```
:::

### Check yourself
- What did you have to look up because the task differed from your lab?
- Which troubleshooting step do you now do first, every time?

Docs: upg etcd dbgc

## Day 3: Scenario round, networking and storage
Goal: Finish reworded scenarios for services, networking and storage, and close the gaps they reveal.

### Learn (10 min)
- Networking scenarios often hide the requirement in the wording: "only from", "on port", "in namespace". Underline those words before you write YAML.
- For storage scenarios, check the StorageClass, binding mode and access mode before you write anything: most "my claim is Pending" answers are there.
- **How to learn this:**
  - **Anchor:** Hidden requirements live in small words: only from, on port, in namespace. Underline them before writing YAML.
  - **Inspect or break:** Deliberately drop one of those words from a manifest and see the policy or claim do the wrong thing.
  - **Recall check:** Without notes, say what happens to a `Retain` volume after its claim is deleted.
  - **Log it:** Log each failed or over-budget scenario in `notes/scenarios.md`.
  - **Next:** Day 4 gets the simulator logistics settled.
- **Read more:** [Gateway API](https://kubernetes.io/docs/concepts/services-networking/gateway/); [Storage classes](https://kubernetes.io/docs/concepts/storage/storage-classes/)

### Do
1. Reword six tasks from your `drills/` bank for Services, DNS, Ingress, Gateway API, NetworkPolicy, PVs, PVCs and StorageClasses into `drills/exam/week-14-network-storage.md`. Do them across lab-k3s and lab-kubeadm and log each in `notes/scenarios.md`.
2. Short set:
   - E6 (5 min) `use-context lab-k3s`. Create a Gateway `web-gw` in namespace `gw` using GatewayClass `eg`, listening for HTTP on port 8080 for hostname `*.gw.lab.test`, and allow routes from all namespaces.
   - E7 (6 min) `use-context lab-kubeadm`. Create a StorageClass `slow` with provisioner `nfs.csi.k8s.io` (same parameters as `nfs-csi`), `reclaimPolicy: Retain`, and use it for a 1Gi claim `keep` in `apps`. Delete the claim and show the PV remains.
3. Break it on purpose: in E6 set `allowedRoutes.namespaces.from: Same` and attach an HTTPRoute from another namespace. Read the route's status conditions to see why it isn't accepted.
4. Go through `notes/scenarios.md` and list every scenario that failed or went over budget. That list is the input for day 6.
5. Save solutions to `drills/solutions/exam/week-14-network-storage.md` and commit: `git add notes drills && git commit -m "drill: week 14 scenario round, networking and storage"`.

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

Docs: gw np sc

## Day 4: Rehearse the exam session
Goal: Get the logistics and rules of a simulator session settled so tomorrow is only about the tasks.

### Learn (15 min)
- Read the CKA and CKAD tips page and the candidate handbook in full today. They're the authority on what's allowed, what the environment looks like and how check-in works; anything a third-party guide says comes second.
- In the exam, run the `kubectl config use-context` command given at the top of each task before you do anything else. Do the quick, certain tasks first, flag the long ones, keep troubleshooting out of the last minutes, and verify each result.
- Treat the first session as a measurement, not a verdict. A low first score is common; the review is where the value is.
- **How to learn this:**
  - **Anchor:** The rules are part of the exam. Know them so they cost you no attention on the day.
  - **Inspect or break:** Run the warm-up once with the shell setup skipped, then once with it, and compare the times.
  - **Recall check:** Say your order of work for the first ten minutes without notes.
  - **Log it:** Log the rules that surprised you in `notes/exam-rules.md`.
  - **Next:** Day 5 is the first full simulator session.
- **Read more:** [Important instructions: CKA and CKAD](https://docs.linuxfoundation.org/tc-docs/certification/tips-cka-and-ckad); [Candidate handbook](https://docs.linuxfoundation.org/tc-docs/certification/lf-handbook2)

### Do
1. Read the tips page and the handbook, and write the rules that affect you into `notes/exam-rules.md` (allowed resources, breaks, ID, room, what the terminal provides).
2. Do a 30-minute warm-up of six quick tasks from your drill bank, with the full shell setup at the start, so the routine is fresh.
3. Plan tomorrow: a quiet two-and-a-half-hour slot, the docs bookmarks you're allowed, water, nothing else open.
4. Commit: `git add notes && git commit -m "notes: exam rules and simulator plan"`.

:::details Stuck? Reference notes/exam-rules.md
```text
Format: online, proctored, command line, 2 hours, 15 to 20 tasks, 66% to pass (Linux Foundation pages)
Allowed: Kubernetes docs and its search, Kubernetes blog, Helm docs, Gateway API docs (CKA), the task's Quick Reference box
Environment: tasks run on a designated host (ssh NODE), sudo -i available, no nested ssh, never reboot the base node
Keys: Ctrl+Alt+W instead of Ctrl+W; Ctrl+Shift+C / Ctrl+Shift+V in the terminal
Room: clear desk, private, closed door, one monitor, wired connection preferred, valid government ID
Check the handbook again when you book: these pages change.
```
:::

### Check yourself
- What does the candidate handbook say about the resources you may have open?
- What is your order of work for the first ten minutes of a session?

Docs: tips hand cka

## Day 5: killer.sh session 1
Goal: Take your first killer.sh session under exam conditions: one sitting, no notes, docs only. Allow about 2.5 hours.

### Learn (5 min)
- Exam conditions: one sitting, a two-hour timer, only the terminal and the allowed docs, no notes, no pausing to look things up elsewhere.
- Keep a scratch list of flagged task numbers as you go, so you can return to them in the last half hour.
- **How to learn this:**
  - **Anchor:** Treat the simulator as the real thing, with one sitting and no pausing, so the score tells you something.
  - **Inspect or break:** Practise the flag-and-leave move on the first over-budget task and note how it feels.
  - **Recall check:** Keep the flagged list on paper, not in your head.
  - **Log it:** Dump every miss in `notes/killer-1.md` straight away, with no analysis yet.
  - **Next:** Day 6 turns that dump into a plan.
- **Read more:** [killer.sh](https://killer.sh/); [Important instructions: CKA and CKAD](https://docs.linuxfoundation.org/tc-docs/certification/tips-cka-and-ckad)

### Do
1. Start the session from your exam account. Set up the shell first.
2. Work through the tasks in your order: certain ones first, flag the long ones, troubleshooting before the final 30 minutes.
3. Verify every result before moving on.
4. When time is up, stop, even mid-task. Note your score and which tasks you didn't reach.
5. Write a raw dump into `notes/killer-1.md` straight away: every task you missed, skipped or ran slowly, while you still remember why. Don't analyse yet.
6. Commit: `git add notes && git commit -m "drill: killer.sh session 1 raw notes"`.

:::details Stuck? Reference first-ten-minutes routine
```text
1. Shell setup (alias, completion, $do, $now, vimrc): 2 minutes
2. Skim every task title and weight; mark quick wins and the long ones
3. Task 1: run its use-context line, read all of it, do it, verify
4. Flag anything that passes its budget; write the number on the scratch list
5. Fix-it habit: when a task overruns its budget, practise the flag-and-leave move. Write its number on your scratch list, leave it in whatever state it is in, and return only in the last 30 minutes.
6. Troubleshooting before the final 30 minutes; leave 10 minutes to revisit flags
```
:::

### Check yourself
- How many tasks did you reach, and how many did you flag?
- Did you run the context command for every task?

Docs: killer tips

## Day 6 (weekend): Review every miss
Goal: Turn session 1 into a precise list of weaknesses and fixes, and redo every task you missed. Allow a full day, about 5 hours.

### Learn (10 min)
- Simulator sessions usually stay open for a while after you finish (check your account), so you can redo tasks in the same environment and read the provided solutions.
- Classify each miss: knowledge (didn't know how), speed (knew how, too slow), reading (misread the task), or verification (did it wrong and didn't check). Each needs a different fix.
- **How to learn this:**
  - **Anchor:** Classify each miss. Knowledge, speed, reading and verification have different cures.
  - **Inspect or break:** Redo each missed task in the simulator without the solution, then compare. Inspect where your answer and the solution diverge.
  - **Recall check:** Rank your weaknesses by exam weight without looking at the notes first.
  - **Log it:** Record each classification in `notes/killer-1.md` and the top ten in `notes/week-15-plan.md`.
  - **Next:** Week 15 spends its time on exactly this list.
- **Read more:** [killer.sh](https://killer.sh/); [Kubernetes documentation home](https://kubernetes.io/docs/home/)

### Do
1. For each task you missed or ran slowly, redo it in the simulator environment without looking at the solution, then compare with the provided solution.
2. Classify each one in `notes/killer-1.md`: knowledge, speed, reading or verification, plus the one-line fix.
3. For every knowledge gap, read the relevant kubernetes.io page and write a new drill in `drills/exam/` that tests exactly that.
4. For every speed gap, find a faster command or generator and drill it five times.
5. Build your week 15 plan in `notes/week-15-plan.md`: the top ten weaknesses, ordered by exam weight (troubleshooting first).
6. Break it on purpose: redo your slowest task once with generators and docs shortcuts deliberately removed and once with them, and record the time saved.
7. Write `notes/week-14.md`, commit, push, open a pull request with what you learned, and merge it:
   ```bash
   git add . && git commit -m "notes: killer.sh session 1 review and week 15 plan" && git push -u origin phase-04/week-14-simulation
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Stuck? Reference classification table
```text
| task | category     | cause                          | one-line fix                       | drill |
|------|--------------|--------------------------------|------------------------------------|-------|
| 4    | knowledge    | didn't know PV expansion flag  | allowVolumeExpansion on the class  | d-12  |
| 9    | speed        | typed the NetworkPolicy by hand| copy from docs, edit selectors     | d-13  |
| 11   | reading      | missed "in namespace x"        | underline scope words              | n/a   |
| 15   | verification | pod Running but wrong image    | check with jsonpath                | d-14  |
```
Order the week 15 plan by weight, troubleshooting first, then cluster architecture.
:::

### Check yourself
- Which category (knowledge, speed, reading, verification) cost you the most points?
- What are your top three weaknesses, and is each now a drill in `drills/exam/`?
- Which single change would raise your score most in one week?

Docs: killer kdocs tips
