---
week: 15
phase: 4
title: Final review and the exam
short: Final review and exam
cluster: lab-kubeadm and lab-k3s
branch: phase-04/week-15-exam
summary: Take the second killer.sh session, fix remaining weak spots, then book and sit the exam.
lede: The last week before the CKA: close your remaining weak spots with targeted drills, take the second simulator session, settle the logistics, and sit the exam. When you pass, tag the repo `cka-passed`.
links: cka hand tips killer
---
This is the last week of the CKA phase. You will close the weak spots your killer.sh review found, take the second simulator session to see how much you improved, book the exam, rest, and sit it. Each day teaches one skill (how to close a gap properly, how to use speed drills, how to compare two sessions, how to book and prepare for a proctored exam, how to stay calm, how to run the exam itself), with worked answers and the reasons behind them.

:::note
**Outside reading this week:** three days need another website, and each says so in a box at the top. **Day 1** has you check the Kubernetes version the exam uses. **Day 4** has you read the booking and system-check instructions and book the exam. **Day 6** has you re-read the exam rules. This course cannot give you those details safely, because exam prices, rules, the version and what a registration includes all change, so wherever this week mentions them, **check the current Linux Foundation pages**. At the time this course was written, the Linux Foundation described the exam as online and proctored, entirely hands-on at a command line, 2 hours, 15 to 20 tasks, with a 66% passing score, one free retake included with the registration, and a result by email. Treat all of that as a prompt to verify, not as fact.
:::

### Exam habits
These four habits are the whole exam strategy. You will practise them every day this week.
- Run the `kubectl config use-context` command at the top of each task before anything else.
- Do the quick, certain tasks first and flag the long ones for later.
- Troubleshooting is the biggest domain (about 30% at the time of writing), so don't leave it until the last minutes.
- Verify each result, for example that pods are `Running` and the image is the one asked for, not just that your command succeeded.

### This week's git habit
- Today's branch is `phase-04/week-15-exam`, created on Day 1.
- Every day ends with a commit, for example `drill: week 15 weak spots 1 to 5`.
- Day 6 ends with a push, a pull request, a merge and the tag `cka-passed` (only after you pass).

## Day 1: Weak spots, part one
Goal: Work through the top five items on your week 15 plan until each is inside its budget twice in a row.

:::note
**Outside reading needed today: one short check on another website.** Open the Linux Foundation's CKA exam page (https://training.linuxfoundation.org/certification/certified-kubernetes-administrator-cka/) and note which **Kubernetes version** the exam environment uses. This page cannot tell you reliably, because it changes as new Kubernetes versions come out. **Check the current Linux Foundation pages.** Everything else is on this page.
:::

### Learn (20 min)

#### Targeted practice beats volume
With one week left, doing more of everything is a poor use of time. Your review gave you a ranked list. A weak spot is not "closed" because you read about it; it is closed when you do it **correctly and inside its budget, twice in a row**. Then you leave it alone and move to the next, so you do not over-polish what you already have.

A fitness comparison: a runner with one weak knee does not run more miles, they do the exercises for the knee until it holds. It breaks down in one way: your weaknesses can change between days, so re-check the plan midweek.

#### The closing loop for one weak spot
```text
1. Say the one-line fix aloud ("snapshot needs four TLS flags").
2. Run the drill cold with a timer.
3. Verify with a proof command.
4. Correct and in budget?  -> that is run 1. Do it once more.
5. Two clean runs in a row -> tick it off and move on.
6. Needed more than two runs? Log it in notes/mistakes.md: it is a real weakness, so re-check it on Day 5.
```
"Cold" means shell reset, docs only, no copy from your last attempt.

#### Order by weight
Spend your time where the marks are: troubleshooting first, then cluster architecture, then networking, workloads, storage (the order of your Week 14 Day 6 plan). If two weak spots cost you the same, pick the one that appears in more task types (for example NetworkPolicy shows up in networking *and* troubleshooting).

#### Your lab versus the exam's version
Kubernetes releases a new minor version every few months, and the exam environment follows with a delay. If your lab runs a different minor from the exam, almost everything is the same, but a few things can differ: an API version, a changed default, a flag that was renamed or removed. You do not need to master two versions; you need to **know the gap exists** and to know how to check a single field quickly. `kubectl explain` reads the schema from the cluster you are connected to, so it always matches that cluster.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Closed (weak spot) | Correct and inside budget twice in a row |
| Cold run | Doing a task from scratch with no notes and a fresh shell |
| Version skew | The gap between two Kubernetes versions (your lab versus the exam) |
| Release notes | The project's list of what changed in each version, including removals |

### Do
1. Start the branch and open your plan:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-04/week-15-exam
   cat notes/week-15-plan.md
   ```
   You should see the ten ranked weaknesses you wrote on Week 14 Day 6. If the file is missing, you skipped the review; rebuild it from `notes/killer-1.md` first.
2. Check your practice cluster matches the exam's Kubernetes version (from the Linux Foundation page you just read). Run the commands in the reference box below. If your minor differs, note the differences that could matter, such as a newer `kubectl` output format, a removed flag or an API version change. Read the release notes for any minor between yours and the exam's, looking for "removed" and "deprecated".
3. For weak spots 1 to 5, run the closing loop: drill, verify, repeat. Stop each at two clean runs inside budget.
4. Run one random break from `drills/breakfix/break.sh` and fix it inside 8 minutes, using the funnel (nodes, pods not Running, describe and events, logs, node-level checks).
5. Break it on purpose: pick your weakest spot and run it **with a new twist** (a different namespace, a changed port, one extra requirement). If it falls apart, you had memorised the answer rather than learned it, so drill the twisted version too.
6. Commit the drills you touched:
   ```bash
   git add drills notes && git commit -m "drill: week 15 weak spots 1 to 5"
   ```

:::details Reference version-difference checks, and how to read them
```bash
kubectl version
kubectl get nodes -o custom-columns=NAME:.metadata.name,KUBELET:.status.nodeInfo.kubeletVersion
kubectl api-resources | wc -l
kubectl explain pod.spec.containers.resources    # check fields the release notes mention
```
`kubectl version` prints a client version and a server version, something like `v1.3x.y`; the part that matters is the middle number (the minor). The second command shows each node's kubelet version, which can differ from the API server during an upgrade. `api-resources` lists every kind your cluster knows; if a count differs a lot from what you expect, a feature or CRD set differs. `explain` shows whether a field exists in *this* cluster. Compare your minor with the exam's. For each minor between them, search its release notes page for "deprecat" and "removed" and note anything you used in drills.
:::
:::details Worked example: closing one weak spot (etcd snapshot flags)
Weak spot: "etcd backup: forgot a TLS flag, 11 minutes". One-line fix: *four flags: endpoints, cacert, cert, key, read the paths from the etcd manifest.* Drill: on `cp1`, read the paths, build the snapshot command from them (the `snapshot save` line from Week 13 Day 2, saving to `/tmp/snap.db`), then check the file:
```bash
sudo grep -E 'cert-file|key-file|trusted-ca-file' /etc/kubernetes/manifests/etcd.yaml
sudo etcdutl snapshot status /tmp/snap.db -w table
```
Run 1: 5 minutes, correct. Run 2: 3 minutes, correct. Closed. Twist for step 5: "save it to `/opt/backup/week15.db`". The folder does not exist, so you must make it first:
```bash
sudo mkdir -p /opt/backup
```
:::

### Check yourself
:::details Which weak spots are now clean twice in a row, and which aren't?
List them by name. The ones that needed a third run or more stay on your radar for Day 5; do not pretend they are closed.
:::
:::details Does your lab's Kubernetes version match the exam's?
Answer with two version numbers. If they differ, name one thing you checked in the release notes that could matter (or say you found nothing relevant).
:::

Docs: tips cka

## Day 2: Weak spots, part two, and a speed set
Goal: Clear weak spots 6 to 10, then run a fast mixed set to check nothing has slipped.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The two links at the bottom (JSONPath and the kubectl quick reference) are pages worth knowing the names of for the exam.
:::

### Learn (20 min)

#### What a speed set is for
A **speed set** is a pile of short tasks, two to four minutes each, done back to back with docs only. It does not teach new things. It keeps the *small* skills sharp: generators, `jsonpath`, label selectors, quota and RBAC one-liners. These small tasks are exactly the quick points you bank first in the exam, so a slip here is expensive and common. Think of scales practice for a pianist: no one performs scales, but fingers that have not played them lose accuracy.

#### Four small skills that decide the set
1. **Generators.** `k run`, `k create deploy`, `k create role`, `k create quota`, `k expose`, `k create sa` all write objects with no YAML. Only objects with *fields no generator offers* (a readiness probe, a volume) need an edit.
2. **Selectors.** `-l key=value` filters by label; `-o wide` adds the node and IP columns. Together they answer "which pods with this label, and where?".
3. **JSONPath.** Kubernetes can print any field of the object tree:
   ```text
   {.spec.clusterIP}                          one field
   {range .items[*]} ... {end}                loop over a list (every pod)
   {range .spec.containers[*]}{.image}{"\n"}{end}   a loop nested inside a loop (every container's image)
   ```
   Pipe the result to `sort -u` to remove duplicates.
4. **Reading an error.** If a creation is rejected, the message names the cause (for example a quota that demands memory requests). Read it, do not retry blindly.

#### Services, in a sentence, because S3 needs it
A Service has a `port` (what clients connect to) and a `targetPort` (the port *on the pod* it forwards to). If `targetPort` is wrong, the Service exists, has endpoints and looks healthy, but connections fail, because it forwards to a port nothing is listening on. The proof is to read the **EndpointSlice** (the Service's list of pod addresses and ports) and to test the pod IP directly on the port you think it uses.

#### Quotas and why they bite
A **ResourceQuota** caps what a namespace may use: number of pods, total memory requests, and so on. If a quota counts a resource such as `requests.memory`, then every new pod in that namespace **must declare** that request, or the API rejects it. So after S4 below, creating a pod with no memory request fails with a message like `must specify requests.memory`. That error is the quota working.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Speed set | Short back-to-back tasks to keep small skills sharp |
| JSONPath | A mini-language to pick fields out of an object's tree |
| EndpointSlice | The list of pod IPs and ports a Service sends traffic to |
| targetPort | The port on the pod a Service forwards to |
| ResourceQuota | A cap on what one namespace may use or create |

### Do
1. Work through weak spots 6 to 10 as yesterday: closing loop, two clean runs inside budget each. Log any that needed more than two runs.
2. Speed set (25 minutes, 2 to 4 minutes each), docs only, shell setup typed first:
   - S1 `use-context lab-kubeadm`. Create namespace `final` and a pod `probe` (`nginx:stable`) with a readiness probe on `/` port 80 every 5 seconds.
   - S2 Give pod `probe` a label `tier=web`, then list all pods in `final` with that label and their node.
   - S3 Expose `probe` as a ClusterIP Service `probe` on port 8080 to port 80.
   - S4 Create a ResourceQuota `final` in `final` that allows at most 4 pods and 2Gi of memory requests.
   - S5 Create a Role `cm-edit` in `final` allowing all verbs on ConfigMaps, bound to ServiceAccount `editor` (create it).
   - S6 Print the image of every container in `kube-system`, one per line, sorted and unique.
   - S7 Cordon `worker2`, show it, and uncordon it.
   - S8 Find the pod using the most memory in all namespaces.
3. Open the worked solutions and compare.
4. Break it on purpose: delete the S3 Service and create it again with `--target-port=8080`, then find why it fails. This shows the endpoint on port 8080:
   ```bash
   k -n final delete svc probe
   k -n final expose pod probe --port=8080 --target-port=8080
   k -n final get endpointslice -l kubernetes.io/service-name=probe
   ```
   Then test from a throwaway pod, as in Week 13 Day 3. Run it in `default`, not `final`: S4's quota would reject a pod with no memory request. Use `k -n final get pod probe -o wide` for `POD_IP`. The pod IP on port 80 answers while the Service name on 8080 fails, which proves the Service points at the wrong port:
   ```bash
   k -n default run t --rm -it --image=busybox:stable --restart=Never -- sh
   wget -qO- -T2 http://POD_IP:80
   wget -qO- -T2 http://probe.final:8080
   exit
   ```
5. Commit:
   ```bash
   git add drills notes && git commit -m "drill: weak spots 6 to 10 and speed set"
   ```

:::details Worked solutions, speed set, and why each works
```bash
# S1
k config use-context lab-kubeadm
k create ns final; k config set-context --current --namespace=final
k run probe --image=nginx:stable $do > probe.yaml
vi probe.yaml        # under the container add:  readinessProbe: {httpGet: {path: /, port: 80}, periodSeconds: 5}
k apply -f probe.yaml && k get pod probe
# S2
k label pod probe tier=web; k get pods -l tier=web -o wide
# S3
k expose pod probe --port=8080 --target-port=80
k get endpoints probe        # should show POD_IP:80
# S4
k create quota final --hard=pods=4,requests.memory=2Gi
k describe quota final
# S5
k create sa editor; k create role cm-edit --verb='*' --resource=configmaps
k create rolebinding cm-edit --role=cm-edit --serviceaccount=final:editor
k auth can-i delete configmaps --as=system:serviceaccount:final:editor    # yes
# S6
k -n kube-system get pods -o jsonpath='{range .items[*]}{range .spec.containers[*]}{.image}{"\n"}{end}{end}' | sort -u
# S7
k cordon worker2; k get node worker2; k uncordon worker2
# S8
k top pod -A --sort-by=memory | head -2
```
Notes. S1: the probe is the only field with no generator flag, so you generate, then add it; `readinessProbe` sits inside the container entry, at the same level as `image`. The `set-context` line makes `final` your default namespace; reset it afterwards, or you will be in the wrong namespace next task:
```bash
k config set-context --current --namespace=default
```
S3: `--target-port` is the pod's port. S4: describing the quota shows Used versus Hard; try creating a pod with no memory request afterwards and read the rejection. S6: the nested `range` is the whole trick: the outer loop is over pods, the inner over each pod's containers. S7: after `cordon`, STATUS reads `Ready,SchedulingDisabled`. S8: `top` needs metrics-server; `head -2` shows the header and the top row; if `top` says "Metrics API not available", metrics-server is missing on your lab: install it as in Week 13 Day 1 (the exam clusters have what the task needs).
:::

### Check yourself
:::details Did any speed task take more than four minutes? Why?
Name the task and the cause (typing YAML, searching for the probe fields, jsonpath syntax). Each cause has a fix from the list in Learn: generator, `k explain`, or a drilled snippet.
:::
:::details Can you write the nested jsonpath range in S6 without the docs?
`{range .items[*]}{range .spec.containers[*]}{.image}{"\n"}{end}{end}`: one `range` per list, each closed with its own `{end}`. If you hesitate, drill it five times; it is a classic quick point.
:::

Docs: qref jsonpath

## Day 3: killer.sh session 2
Goal: Take the second simulator session under exam conditions and measure the change since session 1. Allow about 2.5 hours.

:::note
**Outside reading needed today: yes, on killer.sh.** As on Week 14 Day 5, the simulator is on the killer.sh website (https://killer.sh/), reached from your Linux Foundation exam account. Read its on-screen instructions before you start, and check your account for what your registration includes and how long the session is open (the Linux Foundation has described two attempts, each open for 36 hours from activation: **check the current Linux Foundation pages**). Activate it only when you have a clear 2.5-hour block.
:::

### Learn (15 min)

#### The point is comparing like with like
Session 1 gave you a baseline. Session 2 is the same measurement a week later, so the **only** thing that should differ is you. That means the same rules: one sitting, two hours, no notes, docs only. If you relax the rules, the comparison is worthless, like weighing yourself with and without shoes and calling the difference weight loss.

A caution worth knowing before you start: the two simulator sessions may contain the same tasks as each other (check killer.sh's own instructions to see whether yours do). If they do, part of any score gain is simply remembering. So do not judge yourself only by the headline score. Look at the **method measures** in the comparison table: did you triage? Did you flag and return? Did you run the context command every time? Did you leave time at the end? Those are the things that transfer to the real exam.

#### Run your routine without deciding
By now your routine should run itself:
```text
Shell setup (2 min) -> skim all tasks -> classify Q/M/L -> quick ones first
Every task: context, read, do, verify
Over budget: flag, move on
Troubleshooting before the last 30 minutes; last 10 minutes for flags and re-checks
```
During the session, watch yourself: do you ever stop and think "what should I do next?" If yes, your routine is not automatic yet, and that is a finding in itself.

#### The fix-it habit, practised once on purpose
A task that leaves a broken thing behind (a pod you half-created, a manifest with an error that nonetheless got applied) can hurt later tasks and clutter your `get` output. The habit: when you notice that a resource is wrong, repair or delete it, then re-verify, before you move on. Do it once deliberately today so it is familiar.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Baseline | Your first measurement, to compare against |
| Method measure | A number about *how* you worked (tasks flagged, time left), not just the score |
| Fix-it habit | Repair or delete what a task left broken, then re-verify |

### Do
1. Say your first-ten-minutes routine aloud, then take the session. Keep a list of flagged task numbers on paper, as in session 1.
2. Afterwards, note the score and compare it with session 1 in `notes/killer-2.md` using the template below.
3. Dump every missed or slow task with its category (knowledge, speed, reading, verification), as on Week 14 Day 6, but only the raw list; Day 4 does the fixing.
4. Fix-it habit: if a task leaves a half-created or broken resource, delete or repair it and re-verify before moving on. If none happened naturally, create one on purpose in your lab (apply a Deployment with a bad image tag) and practise `rollout undo` or delete, then verify.
5. Commit:
   ```bash
   git add notes && git commit -m "drill: killer.sh session 2 raw notes"
   ```

:::details Reference comparison template, and how to read it
```text
| measure              | session 1 | session 2 |
|----------------------|-----------|-----------|
| score                |           |           |
| tasks reached        |           |           |
| flagged / revisited  |           |           |
| knowledge misses     |           |           |
| speed misses         |           |           |
| reading misses       |           |           |
| verification misses  |           |           |
| time left at the end |           |           |
```
How to read it. Score up and misses down in every row is the best case. Score up but still many *speed* misses: you know it but are slow; drill generators. Many *reading* misses: underline scope words. Few misses but few tasks reached: you are accurate but slow, so triage harder and flag sooner. Score flat: look at which category did not move; that is tomorrow's focus.
:::

### Check yourself
:::details Did your score and your number of reached tasks improve?
Answer with the four numbers (two scores, two reached counts). If tasks reached went up but the score did not, you are going faster but sloppier, so verify more.
:::
:::details Which category of mistake is left?
Name the biggest remaining pile. That one gets your time on Day 4.
:::

Docs: killer tips

## Day 4: Review session 2 and book the exam
Goal: Fix what session 2 showed, and book the exam with the logistics checked.

:::note
**Outside reading needed today: yes, on the Linux Foundation's sites.** Booking happens in your Linux Foundation training account (start from the CKA exam page, https://training.linuxfoundation.org/certification/certified-kubernetes-administrator-cka/), and the exact steps, price, scheduling rules, rescheduling deadlines, ID requirements and system check are described in the candidate handbook (https://docs.linuxfoundation.org/tc-docs/certification/lf-handbook2) and the Important Instructions page (https://docs.linuxfoundation.org/tc-docs/certification/tips-cka-and-ckad). They are not paraphrased here, because they change. **Check the current Linux Foundation pages.** The checklist in the Do section tells you what to look for.
:::

### Learn (20 min)

#### Two jobs today: fix gaps, remove surprises
First, spend the morning on session 2's misses the same way as Week 14 Day 6: redo each without the solution, compare, classify, and turn each knowledge gap into a drill. With only a few days left, fix the highest-weight gaps first and accept that you will not fix everything. Second, book the exam and make the logistics boring.

#### Why logistics are part of the exam
A proctored online exam adds rules a normal practice does not have: an ID check, a room check, a system check of your camera, microphone and network, a check-in window, and rules about what may be on your desk. People lose exam slots or get delayed because the system check failed on exam morning. Think of it like catching a flight: your travel skill is irrelevant if you are in the wrong queue. Do all the checks *now*, on the exact computer, in the exact room, on the exact network you will use.

#### How to choose a slot
- Pick a time of day when you usually do your best focused work.
- Leave a buffer *before* it for check-in (the handbook tells you how early to start).
- Avoid days with something stressful right before or after.
- Check the time zone shown on the booking, and write it down.
- Check the rescheduling and cancellation rules in the handbook so you know your options.

#### What to take from the pages
Read with this list and fill in your own words in `notes/exam-day.md`:
```text
Date / time / time zone:
How early do I start check-in?
ID: which kind, name must match exactly?
Computer/browser/network requirements; where is the system check?
Room: desk, walls, door, lighting, monitors, what must be removed?
Allowed on screen: which docs sites?
Breaks: what is the rule?
What if my connection drops?
What if I need to reschedule, and by when?
Result: when, how?
```

#### Words you just met
| Word | Plain meaning |
|---|---|
| System check | A test, run before the exam, that your camera, mic, browser and network work |
| Check-in | The start-of-exam process: ID, room view, rules |
| Buffer | Spare minutes before the slot, so a delay does not make you late |

### Do
1. Redo every task you missed in session 2 (without the solution first), then compare with the provided solutions.
2. Turn each remaining knowledge gap into a drill and run it twice. Work in weight order: troubleshooting and cluster architecture first.
3. Read the two Linux Foundation pages above, then book the exam. Record the date, time, time zone and anything the handbook says to prepare in `notes/exam-day.md`, using the list in Learn.
4. Run the system check the handbook describes, on the machine and network you will use.
5. Break it on purpose: run the system check and write down **every** warning it gives (camera, microphone, browser, network, permissions). Fix each today, not on exam day, then run it again.
6. Commit:
   ```bash
   git add notes drills && git commit -m "notes: session 2 review and exam booking"
   ```

:::details Reference booking checklist (a prompt; the handbook is the authority)
- Exam date and time, with the time zone shown on the booking.
- ID matches the name on the booking exactly; ID is valid and original.
- System check passed on the machine, browser and network you'll use.
- Room: clear desk and walls, door closed, good light, one monitor.
- A plan for the 30 minutes before check-in: water, bathroom, nothing else open.
- A written note of the rescheduling deadline, in case you need it.
:::
:::details Worked example: what to do with a second-session miss when time is short
Miss: "task 9, I did not know how to restore etcd; knowledge gap, troubleshooting-adjacent, high weight". With four days left: (1) read the etcd page's restore section (20 min); (2) do the restore on your lab twice (the restore command and the manifest edit are in Week 14 Day 2: restore into a new data directory, edit the etcd manifest's data `hostPath`, wait, then verify with `k get nodes`); (3) note "restore = new data dir, then edit manifest" as the one-line fix. Do **not** also try to master every Helm option: rank by weight and pick the fixes that cost least per point.
:::

### Check yourself
:::details Is there any task type left that you couldn't start without help?
Name it. If there is one, it is tomorrow's light-review item, and note whether it is high weight; if low weight, you may choose to leave it.
:::
:::details Have you checked the handbook's ID and room requirements yourself?
Answer from your own `notes/exam-day.md`, not from a summary. If a line says "I think", go back to the page.
:::

Docs: hand cka tips

## Day 5: Light review and rest
Goal: Keep everything fresh without tiring yourself, and prepare for exam day.

:::note
**Outside reading needed today: a quick re-read of the candidate handbook's room and ID sections** (https://docs.linuxfoundation.org/tc-docs/certification/lf-handbook2), so that nothing about check-in is a surprise tomorrow. **Check the current Linux Foundation pages** if anything has changed since you booked. Everything else is on this page.
:::

### Learn (15 min)

#### The day before is for confidence
By now, knowledge is mostly fixed. A late cram adds little, and tiredness subtracts a lot: a tired person misreads "namespace x" as "namespace y". The best use of today is a short, familiar, *successful* practice, an early night, and a prepared room. Compare an athlete's last day before a race: a gentle run and a good meal, not a marathon.

#### A routine card
Decide your plan once, write it on a card, and tomorrow you simply follow it. A good card is short enough to read in ten seconds:
```text
SETUP (2 min): alias, completion, do, now, vimrc
READ ALL TASKS, mark Q / M / L
PER TASK: use-context -> read -> do -> verify
OVER BUDGET: flag, move on
ORDER: quick first, troubleshooting before the last 30 min, last 10 min for flags
```
Your card is for *you* to rehearse today; check the exam rules about what is allowed on the desk before you plan to use it in the exam (the handbook decides, and many proctored exams do not allow notes).

#### Handling annoyances before they happen
Small things steal minutes: a paste that does not work, a font too small to read, a terminal that scrolls oddly. Rehearse them. The exam browser has its own shortcuts (the course's earlier notes say Ctrl+Shift+C and Ctrl+Shift+V copy and paste in the terminal and Ctrl+Alt+W replaces Ctrl+W; confirm in the Important Instructions page). Practise using the zoom to make text bigger, and pasting with the terminal shortcut, so neither is new on the day.

#### Nerves are normal
If your pulse rises on a hard task, the fix is mechanical, not motivational: breathe for ten seconds, then go back to "context, read, do, verify" on the next task. A failed task does not fail the exam, because you only need about two thirds of the marks overall.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Routine card | A short written plan you follow without deciding |
| Taper | Reducing practice before an event so you arrive fresh |

### Do
1. Do a 30-minute mixed set of tasks you know well (pick six from your closed weak spots and speed set), with the full shell setup, to finish on a good run. Stop at 30 minutes.
2. Re-read `notes/mistakes.md` once, slowly, and the exam habits from the week intro.
3. Prepare the room and desk according to the handbook, and lay out your ID. Walk through the room as the proctor would see it: clear desk, walls, door, lighting, one monitor.
4. Write your first-ten-minutes routine on a card in `notes/exam-day.md`: setup, read the task list, pick the quick ones.
5. Break it on purpose: rehearse one exam-day annoyance. Make your terminal font small and use the zoom to enlarge it; copy a command from a docs page and paste it into the terminal with Ctrl+Shift+V (and `k explain` something to prove the paste worked).
6. Plan tomorrow's morning: wake time, food, water, bathroom, the 30 minutes before check-in with nothing else open, and what to do if the system check fails (the handbook's support contact). Then stop studying. Commit:
   ```bash
   git add notes && git commit -m "notes: exam day routine"
   ```

:::details Reference routine card
```text
Setup (2 min) -> read all tasks -> quick wins first -> flag at budget
Every task: context line, read, do, verify
Troubleshooting before the last 30 minutes; 10 minutes for flags
```
Why this shape: it has only four verbs you repeat, so under stress you can run it without thinking.
:::
:::details If you feel you "must" study more tonight (a gentle rule)
Allow yourself one 20-minute activity, chosen from: re-reading your mistakes list, or one familiar generator drill. No new topics. New topics at night raise anxiety and rarely stick. Then rest.
:::

### Check yourself
:::details Can you recite your first-ten-minutes routine?
Say it aloud once: setup, read all tasks and classify, per task context-read-do-verify, flag at budget. If you can, stop.
:::
:::details Is the room set up according to the handbook?
Tick off the handbook's list item by item, in your own notes. If you are unsure about one item, check it today, not tomorrow morning.
:::

Docs: hand tips

## Day 6 (weekend): Sit the CKA
Goal: Sit the exam. When you pass, tag the repo `cka-passed` and add a short write-up of what the exam covered to `notes/`.

:::note
**Outside reading needed today: the Linux Foundation's exam instructions, once, before you start.** Re-read the Important Instructions page (https://docs.linuxfoundation.org/tc-docs/certification/tips-cka-and-ckad) and the check-in section of the candidate handbook (https://docs.linuxfoundation.org/tc-docs/certification/lf-handbook2). Your booking confirmation and those pages are the authority on timing, ID and rules. **Check the current Linux Foundation pages.** Their details are not repeated here, because they change.
:::

### Learn (15 min)

#### Trust your routine
You have practised the same routine many times: the point of today is not to think of anything new, it is to run it. If you notice you are inventing a new method mid-exam, stop and return to the card.

#### The shape of a good exam, hour by hour
```text
0:00 - 0:10   Check-in is done. Shell setup (alias, completion, $do, $now, vimrc). Skim every task and its weight.
0:10 - 0:55   Quick, certain tasks first. Context line, read, do, verify. Flag at budget.
0:55 - 1:35   Medium tasks, troubleshooting among them. Budget about 8 minutes each; flag at budget.
1:35 - 1:50   Go back to flagged tasks and take partial credit where you can.
1:50 - 2:00   Re-verify: did a task leave anything broken? Did you run each context line?
```
Those minute marks are a guide, not a rule; adjust to the number and weights of tasks on your screen.

#### Inside the exam, in practice
- **Context line first**, always. A correct answer on the wrong cluster is zero.
- **Read the whole task** before typing, and note the namespace, the names and the proof.
- **Use `ssh NODE` and `exit`** exactly as the task says: do node tasks, then `exit` back to the base terminal. (Nested ssh is not supported, as the instructions say; check them.)
- **Docs are allowed** (the sites the Important Instructions list); use search and copy the example.
- **Verify** with one proof command per task.
- **Do not leave a mess.** If a task leaves a broken or half-created resource, repair or delete it and verify before moving on.
- **Do not discuss** the tasks afterwards. The exam has confidentiality rules; your write-up describes *areas*, not task text.

#### If something goes wrong
- A task seems impossible: flag it, move on. It is worth the same as an easy one of equal weight.
- Your terminal or connection misbehaves: follow the handbook's instructions for contacting the proctor; this is why you read them.
- You make a mistake that deletes the wrong thing: breathe, read what exists (`k get ...`), recreate it. Panic costs more than the mistake.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Confidentiality | You may not share or copy task text; you describe areas only |
| Partial credit | Marks for the correct parts of a task you did not finish |
| Retake | A second attempt (the course's earlier notes say one is included with the registration; check your own) |

### Do
1. Check in early, as the handbook describes, with your ID ready and the room prepared. Do not study in the last hour; walk or have water.
2. Sit the exam with your routine: shell setup, scan the tasks, certain ones first, flag and return. Run the context line for every task, verify every result, and repair or delete anything a task leaves broken before you move on.
3. Afterwards, while it's fresh, write `notes/cka-exam.md`: which areas the tasks covered (no task text; respect the exam's confidentiality rules), what felt hard, what your preparation got right, and what you'd change.
4. When the result arrives (the Linux Foundation tells you how and when) and you've passed, merge the week and tag the repo:
   ```bash
   git add notes && git commit -m "notes: CKA exam write-up"
   git push -u origin phase-04/week-15-exam
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   git tag -a cka-passed -m "Passed the CKA"
   git push origin cka-passed
   ```
   `git tag -a` makes an annotated tag (a labelled bookmark on the current commit), and `git push origin cka-passed` sends it to GitHub, which does not push tags automatically.
5. If you didn't pass, use the retake your registration includes (check it): classify the misses from memory as knowledge, speed, reading or verification, put two more weeks of targeted drills in front of a new date, and rebook. Merge the week as in step 4 but skip the two tag lines: tag only when you pass. A fail is information, not a verdict.

:::details Reference outline for notes/cka-exam.md
```text
# CKA exam write-up
Date, duration used, result
Domains met (no task text): which areas, rough share of time
What felt hard / easy
What my preparation got right
What I'd change
Advice for the next learner
```
Keep it about areas and habits ("a lot of troubleshooting; the etcd and RBAC procedures; docs search saved me twice"), and leave out anything that reads like a task question.
:::

### Check yourself
:::details Is your write-up useful to someone preparing next year, without breaching the exam rules?
It should describe areas, difficulty and habits that helped, and contain no task wording, answers or specific values.
:::
:::details Is `cka-passed` on the merge commit in `main`?
Check with these commands. If the tag is on the branch commit instead, delete and recreate it on `main`.
```bash
git switch main && git pull
git log --oneline -3
git tag --points-at HEAD
```
:::
:::details What from phases 2 to 4 will you lean on most in Istio and KubeVirt?
Typical answers: reading `describe` and events, NetworkPolicy and Services (Istio sits on top of them), RBAC, and the funnel for finding faults. Name the two you will rely on most.
:::

Docs: cka hand
