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
The exam is online and proctored, entirely hands-on at a command line, and gives you 2 hours. The Linux Foundation says it has 15 to 20 tasks and a 66% passing score, and lists it at $445, billed in USD, with one retake included; check the current price when you book. Its CKA page names the Kubernetes version the exam runs (v1.37 when this was written), so check that again when you book.

### Exam habits
- Run the `kubectl config use-context` command at the top of each task before anything else.
- Do the quick, certain tasks first and flag the long ones for later.
- Troubleshooting is 30%, so don't leave it until the last minutes.
- Verify each result, for example that pods are `Running`, not just that your command succeeded.

## Day 1: Weak spots, part one
Goal: Work through the top five items on your week 15 plan until each is inside its budget twice in a row.

### Learn (10 min)
- Targeted practice beats volume now. Each weak spot gets a specific drill, repeated until it's both correct and fast twice in a row, then left alone.
- Weight your time by the exam: troubleshooting (30%) and cluster architecture (25%) first.
- **How to learn this:**
  - **Anchor:** Practice only the gaps. A weak spot is closed when it is correct and in budget twice running.
  - **Inspect or break:** Run each drill cold and time it. Compare your lab's version with the exam's using `kubectl version`.
  - **Recall check:** Recite the one-line fix for each weak spot before you start its drill.
  - **Log it:** Log which weak spots needed more than two runs in `notes/mistakes.md`.
  - **Next:** Day 2 covers the rest of the list and a speed set.
- **Read more:** [Important instructions: CKA and CKAD](https://docs.linuxfoundation.org/tc-docs/certification/tips-cka-and-ckad); [CKA exam page (Linux Foundation)](https://training.linuxfoundation.org/certification/certified-kubernetes-administrator-cka/)

### Do
1. Start the branch and open your plan:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-04/week-15-exam
   cat notes/week-15-plan.md
   ```
2. Check your practice cluster matches the exam's Kubernetes version (from the Linux Foundation FAQ). If it doesn't, note the differences that could matter, such as a newer `kubectl` output format or an API version change.
3. For weak spots 1 to 5, run the drill, check it, repeat. Stop each at two clean runs inside budget.
4. Run one random break from `drills/breakfix/break.sh` and fix it inside 8 minutes.
5. Commit the drills you touched: `git add drills notes && git commit -m "drill: week 15 weak spots 1 to 5"`.

:::details Stuck? Reference version-difference checks
```bash
kubectl version
kubectl get nodes -o custom-columns=NAME:.metadata.name,KUBELET:.status.nodeInfo.kubeletVersion
kubectl api-resources | wc -l
kubectl explain pod.spec.containers.resources    # check fields the release notes mention
```
Compare the minor with the version on the Linux Foundation CKA page. Read the release notes for any minor between yours and the exam's for removed flags and changed defaults.
:::

### Check yourself
- Which weak spots are now clean twice in a row, and which aren't?
- Does your lab's Kubernetes version match the exam's?

Docs: tips cka

## Day 2: Weak spots, part two, and a speed set
Goal: Clear weak spots 6 to 10, then run a fast mixed set to check nothing has slipped.

### Learn (5 min)
- Speed sets are short tasks with tight budgets, done back to back. They keep generators and docs paths fresh without tiring you before the simulator.
- **How to learn this:**
  - **Anchor:** Speed sets are short and back to back. They keep generators and `jsonpath` in your fingers.
  - **Inspect or break:** Break S3 on purpose with a wrong `targetPort`, then find it through the EndpointSlice.
  - **Recall check:** Write the nested `jsonpath` range for S6 without the docs.
  - **Log it:** Log each task over four minutes in `notes/mistakes.md`.
  - **Next:** Day 3 is the second simulator session.
- **Read more:** [JSONPath support](https://kubernetes.io/docs/reference/kubectl/jsonpath/); [kubectl quick reference](https://kubernetes.io/docs/reference/kubectl/quick-reference/)

### Do
1. Work through weak spots 6 to 10 as yesterday.
2. Speed set (25 minutes, 2 to 4 minutes each), docs only:
   - S1 `use-context lab-kubeadm`. Create namespace `final` and a pod `probe` (`nginx:stable`) with a readiness probe on `/` port 80 every 5 seconds.
   - S2 Give pod `probe` a label `tier=web`, then list all pods in `final` with that label and their node.
   - S3 Expose `probe` as a ClusterIP Service `probe` on port 8080 to port 80.
   - S4 Create a ResourceQuota `final` in `final` that allows at most 4 pods and 2Gi of memory requests.
   - S5 Create a Role `cm-edit` in `final` allowing all verbs on ConfigMaps, bound to ServiceAccount `editor` (create it).
   - S6 Print the image of every container in `kube-system`, one per line, sorted and unique.
   - S7 Cordon `worker2`, show it, and uncordon it.
   - S8 Find the pod using the most memory in all namespaces.
3. Break it on purpose: create S3 with `--target-port=8080`, then find why it fails by reading the Service's EndpointSlice and testing the pod IP on port 80.
4. Commit: `git add drills notes && git commit -m "drill: weak spots 6 to 10 and speed set"`.

:::details Reference solutions, speed set
```bash
k create ns final; k config set-context --current --namespace=final
k run probe --image=nginx:stable $do > probe.yaml
#   readinessProbe: {httpGet: {path: /, port: 80}, periodSeconds: 5}
k label pod probe tier=web; k get pods -l tier=web -o wide
k expose pod probe --port=8080 --target-port=80
k create quota final --hard=pods=4,requests.memory=2Gi
k create sa editor; k create role cm-edit --verb='*' --resource=configmaps
k create rolebinding cm-edit --role=cm-edit --serviceaccount=final:editor
k -n kube-system get pods -o jsonpath='{range .items[*]}{range .spec.containers[*]}{.image}{"\n"}{end}{end}' | sort -u
k cordon worker2; k get node worker2; k uncordon worker2
k top pod -A --sort-by=memory | head -2
```
:::

### Check yourself
- Did any speed task take more than four minutes? Why?
- Can you write the nested jsonpath range in S6 without the docs?

Docs: qref jsonpath

## Day 3: killer.sh session 2
Goal: Take the second simulator session under exam conditions and measure the change since session 1. Allow about 2.5 hours.

### Learn (5 min)
- Same conditions as session 1: one sitting, two hours, no notes, docs only. The point is to compare like with like.
- Apply what you learned: the shell setup first, context command every time, certain tasks first, verify everything.
- **How to learn this:**
  - **Anchor:** The second session compares like with like. Same rules, same routine, new scores.
  - **Inspect or break:** Watch your own routine. Does the context line, setup and flag-and-return all happen without you deciding?
  - **Recall check:** Say your first-ten-minutes routine aloud before you start.
  - **Log it:** Record the score change and the remaining categories in `notes/killer-2.md`.
  - **Next:** Day 4 fixes what session 2 found and books the exam.
- **Read more:** [killer.sh](https://killer.sh/); [Important instructions: CKA and CKAD](https://docs.linuxfoundation.org/tc-docs/certification/tips-cka-and-ckad)

### Do
1. Take the session. Keep a list of flagged task numbers.
2. Afterwards, note the score and compare it with session 1 in `notes/killer-2.md`.
3. Dump every missed or slow task with its category (knowledge, speed, reading, verification).
4. Fix-it habit: if a task leaves a half-created or broken resource, delete or repair it and re-verify before moving on. Practise this once on purpose.
5. Commit: `git add notes && git commit -m "drill: killer.sh session 2 raw notes"`.

:::details Stuck? Reference comparison template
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
```
:::

### Check yourself
- Did your score and your number of reached tasks improve?
- Which category of mistake is left?

Docs: killer tips

## Day 4: Review session 2 and book the exam
Goal: Fix what session 2 showed, and book the exam with the logistics checked.

### Learn (15 min)
- Booking: read the candidate handbook for system requirements, ID, room rules and the check-in process, and run any system check it asks for on the computer you'll use. Don't rely on a guide's summary for any of this.
- Pick a time of day when you usually do your best focused work, and leave a buffer before it for check-in.
- **How to learn this:**
  - **Anchor:** Logistics are part of the exam. Settle ID, room and system check now so exam day is only the tasks.
  - **Inspect or break:** Run the system check on the exact machine and network you'll use, and fix whatever it flags.
  - **Recall check:** List the handbook's ID and room rules from memory, then check yourself against the page.
  - **Log it:** Log the booking details and any check failures in `notes/exam-day.md`.
  - **Next:** Day 5 is for rest.
- **Read more:** [Candidate handbook](https://docs.linuxfoundation.org/tc-docs/certification/lf-handbook2); [Important instructions: CKA and CKAD](https://docs.linuxfoundation.org/tc-docs/certification/tips-cka-and-ckad)

### Do
1. Redo every task you missed in session 2, then compare with the provided solutions.
2. Turn each remaining knowledge gap into a drill and run it twice.
3. Book the exam. Record the date, time and anything the handbook says to prepare in `notes/exam-day.md`.
4. Run the system check the handbook describes, on the machine and network you'll use.
5. Break it on purpose: run the system check and write down every warning it gives (camera, microphone, browser, network). Fix each today, not on exam day.
6. Commit: `git add notes drills && git commit -m "notes: session 2 review and exam booking"`.

:::details Stuck? Reference booking checklist
- Exam date and time, with the time zone shown on the booking.
- ID matches the name on the booking exactly; ID is valid and original.
- System check passed on the machine, browser and network you'll use.
- Room: clear desk and walls, door closed, good light, one monitor.
- A plan for the 30 minutes before check-in: water, bathroom, nothing else open.
:::

### Check yourself
- Is there any task type left that you couldn't start without help?
- Have you checked the handbook's ID and room requirements yourself?

Docs: hand cka tips

## Day 5: Light review and rest
Goal: Keep everything fresh without tiring yourself, and prepare for exam day.

### Learn (10 min)
- The day before is for confidence, not cramming. A short, familiar set and an early night help more than another mock.
- Re-read your exam habits and `notes/mistakes.md` once, slowly.
- **How to learn this:**
  - **Anchor:** Rest is a preparation task. Familiar, short practice protects what you know.
  - **Inspect or break:** Walk through the room and desk setup as the proctor would see it.
  - **Recall check:** Recite your routine card once, then stop.
  - **Log it:** Note any lingering worry in `notes/exam-day.md` and leave it there.
  - **Next:** Day 6 is the exam.
- **Read more:** [Candidate handbook](https://docs.linuxfoundation.org/tc-docs/certification/lf-handbook2); [Important instructions: CKA and CKAD](https://docs.linuxfoundation.org/tc-docs/certification/tips-cka-and-ckad)

### Do
1. Do a 30-minute mixed set of tasks you know well, with the full shell setup, to finish on a good run.
2. Re-read `notes/mistakes.md` and the exam habits above.
3. Prepare the room and desk according to the handbook, and lay out your ID.
4. Write your first-ten-minutes routine on a card in `notes/exam-day.md`: setup, read the task list, pick the quick ones.
5. Break it on purpose: rehearse one exam-day annoyance, such as a failed paste or a tiny font, and use the on-screen zoom and Ctrl+Shift+V in the terminal.
6. Commit: `git add notes && git commit -m "notes: exam day routine"`.

:::details Stuck? Reference routine card
```text
Setup (2 min) -> read all tasks -> quick wins first -> flag at budget
Every task: context line, read, do, verify
Troubleshooting before the last 30 minutes; 10 minutes for flags
```
:::

### Check yourself
- Can you recite your first-ten-minutes routine?
- Is the room set up according to the handbook?

Docs: hand tips

## Day 6 (weekend): Sit the CKA
Goal: Sit the exam. When you pass, tag the repo `cka-passed` and add a short write-up of what the exam covered to `notes/`.

### Learn (5 min)
- Run the `kubectl config use-context` command given at the top of each task before you do anything else.
- Quick, certain tasks first; flag the long ones; don't leave troubleshooting to the last minutes; verify every result.
- **How to learn this:**
  - **Anchor:** Run your routine and trust the practice. Quick certain tasks first, flag the rest, verify everything.
  - **Inspect or break:** Nothing to inspect or break today. Keep the flagged list on the exam's own notepad if it offers one, and check each result before you move on.
  - **Recall check:** Afterwards, write down from memory what each domain covered, without task text.
  - **Log it:** Log the lessons in `notes/cka-exam.md` while they're fresh.
  - **Next:** Next, phase 5 builds on this with Istio and then KubeVirt.
- **Read more:** [CKA exam page (Linux Foundation)](https://training.linuxfoundation.org/certification/certified-kubernetes-administrator-cka/); [Candidate handbook](https://docs.linuxfoundation.org/tc-docs/certification/lf-handbook2)

### Do
1. Check in early, as the handbook describes.
2. Sit the exam with your routine: shell setup, scan the tasks, certain ones first, flag and return.
3. Afterwards, while it's fresh, write `notes/cka-exam.md`: which areas the tasks covered (no task text; respect the exam's confidentiality rules), what felt hard, what your preparation got right, and what you'd change.
4. When the result arrives and you've passed, merge the week and tag the repo:
   ```bash
   git add notes && git commit -m "notes: CKA exam write-up"
   git push -u origin phase-04/week-15-exam
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   git tag -a cka-passed -m "Passed the CKA"
   git push origin cka-passed
   ```
5. Fix-it habit during the exam: when a task leaves a resource broken, repair or delete it and verify before you move on.
6. If you didn't pass, use the free retake: classify the misses from memory, put two more weeks of targeted drills in front of a new date, and rebook. Tag only when you pass.

:::details Stuck? Reference outline for notes/cka-exam.md
```text
# CKA exam write-up
Date, duration used, result
Domains met (no task text): which areas, rough share of time
What felt hard / easy
What my preparation got right
What I'd change
Advice for the next learner
```
:::

### Check yourself
- Is your write-up useful to someone preparing next year, without breaching the exam rules?
- Is `cka-passed` on the merge commit in `main`?
- What from phases 2 to 4 will you lean on most in Istio and KubeVirt?

Docs: cka hand
