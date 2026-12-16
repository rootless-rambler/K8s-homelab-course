---
week: 1
phase: 1
title: K3s basics, day by day
short: K3s basics
cluster: lab-k3s
summary: Create the private `k8s-lab` repo, install K3s on Rocky Linux 10, then work through pods, Deployments, Services, Ingress, config, probes, storage and a small app with a database, committing at the end of every day.
lede: By day 7 you'll have a single-node K3s cluster on Rocky Linux 10 running a small web app with a database, all defined in the private `k8s-lab` repo you create on day 0, and you can rebuild it from scratch in minutes.
links: labdoc k3s kdocs
---
Eight sessions, Days 0 to 7, of about 1.5 hours an evening (Day 0 is shorter). Assumes you know Linux and Podman, and that K3s goes straight onto the Rocky server as one node. Each day: learn, do, then check yourself.

### This week's git habit
- Day 0 creates the private `k8s-lab` repo, with secrets kept out from the first commit.
- Every day ends with a commit on `main`, using a message such as `feat(week-01): nginx deployment and service`.
- Save every manifest under `phase-01-foundations/week-01/` and never leave one only in `/tmp`.
- Never commit a real Secret: create those with `kubectl` and keep them out of the repo.

### Four rules for the week
1. Type every manifest by hand after the first time you see it. Copy-pasting teaches very little.
2. Break things on purpose, then read `kubectl describe` and the pod events to find out why.
3. Commit your work to the `k8s-lab` repo at the end of each day, starting with the repo itself on day 0.
4. Keep the official Kubernetes docs and the K3s docs open as your reference.

## Day 0: Create the k8s-lab repo
Goal: A private repo with the course layout, with secrets kept out from the first commit, ready to hold everything you build from Day 1 onwards. Allow about 1 hour.

### Learn (15 min)
- A git repository records snapshots of a tree of files. Each commit points at its parent, so history is a chain you can walk back along, compare, and restore from.
- `.gitignore` stops files from being staged, but it only works for files that were never committed. That is why kubeconfigs, keys and real Secret manifests go into it before the first commit.
- gitleaks scans staged changes for anything that looks like a credential. Run as a pre-commit hook, it refuses the commit before a secret ever reaches history.
- The layout splits work by purpose: `apps/` holds things that run, `clusters/` holds per-cluster settings, `phase-*` folders hold exercises, `drills/` holds exam practice, and `notes/` is your write-up. Git does not track empty folders, so each starts with a `.gitkeep` file.
- **How to learn this:**
  - **Anchor:** A commit is a snapshot with a parent; `.gitignore` only affects files git has never tracked.
  - **Break it:** Create a fake `kubeconfig-test` file and a fake private key, try to commit them, and see which guard (ignore rule or gitleaks) stops each.
  - **Recall:** Sketch the repo layout and say what lives in each top-level folder.
  - **Log in `notes/mistakes.md`:** Anything that nearly got committed, and which guard caught it.
  - **Next:** Day 1 installs K3s, and from then on every day ends with a commit to this repo.

### Do
1. Install git and the pre-commit framework on the Rocky host, and set your identity. Make sure `~/.local/bin` is on your `PATH` so `pre-commit` is found:
   ```bash
   sudo dnf install -y git python3-pip
   pip install --user pre-commit
   git config --global user.name "Your Name"
   git config --global user.email "you@example.com"
   git config --global init.defaultBranch main
   ```
2. Create the repo and the folders from the course layout. The `.gitkeep` files let git track the empty folders:
   ```bash
   mkdir ~/k8s-lab && cd ~/k8s-lab && git init
   mkdir -p notes clusters/lab-k3s clusters/lab-kubeadm apps infra drills/breakfix drills/solutions \
     phase-01-foundations/week-01 phase-01-foundations/week-02
   find . -type d -empty -not -path './.git*' -exec touch {}/.gitkeep \;
   ```
3. Write `.gitignore` before anything else, so nothing sensitive can be staged by accident:
   ```bash
   cat > .gitignore <<'EOF'
   # credentials never enter history
   kubeconfig*
   *.kubeconfig
   k3s.yaml
   *.key
   *.pem
   *.crt
   .env
   secrets/
   *-secret.yaml
   !*-sealed-secret.yaml
   # terraform state can hold secrets too
   *.tfstate
   *.tfstate.*
   EOF
   ```
4. Add gitleaks as a pre-commit hook, stage the config (pre-commit refuses to run with an unstaged config), and run it once. The first run builds gitleaks, which can take a minute; if it complains that Go is missing, run `sudo dnf install -y golang` and try again:
   ```bash
   cat > .pre-commit-config.yaml <<'EOF'
   repos:
     - repo: https://github.com/gitleaks/gitleaks
       rev: v8.30.1   # or the latest release tag on the gitleaks GitHub page
       hooks:
         - id: gitleaks
   EOF
   git add .pre-commit-config.yaml
   pre-commit install
   pre-commit run --all-files
   ```
5. Write a short `README.md` (what the repo is, the two clusters, and "rebuild: clone, then `kubectl apply -k`"), a first `notes/week-01.md` with a heading and one line on what you plan to learn, and an empty `notes/mistakes.md` with a heading.
6. Make the first commit. Read `git status` first: nothing secret should be listed.
   ```bash
   git add -A
   git status
   git commit -m "feat: repo skeleton"
   git log --oneline
   ```
7. Create a private repo called `k8s-lab` on GitHub (or your git host), make sure your SSH key is registered with it, and push:
   ```bash
   git remote add origin git@github.com:you/k8s-lab.git
   git push -u origin main
   ```
8. Break it on purpose, in two ways. First, create a kubeconfig-style file and try to stage it. Then create a fake private key, force-add it past the ignore rules, and try to commit:
   ```bash
   touch kubeconfig-test
   git add kubeconfig-test            # refused: the path is ignored
   { echo '-----BEGIN OPENSSH PRIVATE KEY-----'; head -c 200 /dev/urandom | base64; \
     echo '-----END OPENSSH PRIVATE KEY-----'; } > fake-key-test.txt
   git add -f fake-key-test.txt
   git commit -m "test: this should be blocked"
   ```
   Read both messages. Then clean up and confirm the tree is clean:
   ```bash
   git restore --staged fake-key-test.txt
   rm -f kubeconfig-test fake-key-test.txt
   git status
   ```

:::details Stuck? Reference solution for step 8
The first `git add` prints "The following paths are ignored by one of your .gitignore files" because `kubeconfig*` matches the name, and `git check-ignore -v kubeconfig-test` shows which rule did it. The commit of the fake key is stopped by the gitleaks hook, which reports a finding for `fake-key-test.txt` (rule `private-key`) and exits non-zero, so no commit is created. If the commit goes through, the hook is not installed: run `pre-commit install` again, then `git reset --soft HEAD~1`, unstage the file and delete it.

If gitleaks does not catch the key, check that the file contains the full BEGIN and END lines with random text between them. Different rules match different patterns, which is why the hook is a safety net, not a licence to be careless.
:::

### Check yourself
- Why must `.gitignore` exist before the first commit rather than after you notice a mistake?
- If a kubeconfig was pushed last week and deleted today, is the credential safe? What do you do?
- Which folder would a timed CKA task go in, and which folder would a Deployment you keep running go in?

Docs: grec gignore gleaks precommit gbook

## Day 1: Install K3s on Rocky Linux 10
Goal: A working single-node cluster, and a clear picture of what is running inside it.

### Learn (20 min)
- The control plane (API server, scheduler, controller manager, datastore) decides what should run. The node components (kubelet, container runtime, kube-proxy) run it.
- K3s bundles all of this into one binary and one systemd service, and uses containerd rather than Podman. Your rootless Podman setup stays separate and untouched.
- **How to learn this:**
  - **Anchor:** The control plane decides what should run; the node components run it. K3s packs both into one binary and one systemd service.
  - **Break it:** Run `sudo systemctl stop k3s`, watch `kubectl get nodes` fail, start it again and time the recovery. Read `sudo journalctl -u k3s -n 50` as you do.
  - **Recall:** With no notes, name the six components and say which side of the line each sits on.
  - **Log in `notes/mistakes.md`:** Any firewall or SELinux step you missed, and the symptom it caused.
  - **Next:** Day 2 runs your first workload on this cluster, so know where the logs are before you break things.
- **Tutorial (optional):** [Requirements | K3s](https://docs.k3s.io/installation/requirements). Go to: the Firewalld and RHEL 10 sections. Why: a short official checklist of the firewall and cgroup prerequisites on the Red Hat family, to check against your own install steps. About 5 min.

### Do
1. Open the firewall ports K3s needs. If you keep firewalld on, allow the API server and trust the pod and service networks:
   ```bash
   sudo firewall-cmd --permanent --add-port=6443/tcp
   sudo firewall-cmd --permanent --zone=trusted --add-source=10.42.0.0/16
   sudo firewall-cmd --permanent --zone=trusted --add-source=10.43.0.0/16
   sudo firewall-cmd --reload
   ```
2. Install K3s. SELinux can stay enforcing, because the installer pulls the matching SELinux policy package on Red Hat family systems:
   ```bash
   curl -sfL https://get.k3s.io | sudo sh -
   sudo k3s kubectl get nodes
   ```
3. Make `kubectl` work without sudo:
   ```bash
   mkdir -p ~/.kube
   sudo cp /etc/rancher/k3s/k3s.yaml ~/.kube/config
   sudo chown $USER ~/.kube/config
   ```
4. Set up shell completion and an alias:
   ```bash
   sudo dnf install -y bash-completion
   echo 'source <(kubectl completion bash)' >> ~/.bashrc
   echo 'alias k=kubectl' >> ~/.bashrc
   echo 'complete -o default -F __start_kubectl k' >> ~/.bashrc
   source ~/.bashrc
   ```
5. Optional: copy the kubeconfig to your desktop, change the `server:` line from `127.0.0.1` to the server's IP, and run `kubectl` from there.
6. List everything that is running with `kubectl get pods -A`, and look up what each pod is for: CoreDNS, Traefik, metrics-server and the local-path provisioner.
7. Commit. Record the install steps you ran in `clusters/lab-k3s/install.md` (commands and what each did, but never the kubeconfig or the node token), add a few lines to `notes/week-01.md`, and commit:
   ```bash
   cd ~/k8s-lab
   git add clusters/lab-k3s notes
   git status
   git commit -m "feat(week-01): k3s install notes for lab-k3s"
   git push
   ```

### Check yourself
- Why does `kubectl get nodes` show your node as both control plane and worker?
- What does `sudo systemctl status k3s` show, and where would you look for its logs?

Docs: k3sq k3sreq comp compl k9s labdoc

## Day 2: Pods and kubectl fundamentals
Goal: Run a pod, inspect it, break it, and read the error. This is the debugging loop you'll use for the rest of your Kubernetes life.

### Learn (20 min)
- A pod is one or more containers sharing a network namespace and storage. If you've used `podman pod`, the idea is the same.
- Labels and selectors: how Kubernetes groups and finds objects.
- Namespaces: a way to partition one cluster.
- **How to learn this:**
  - **Anchor:** A pod is the smallest runnable unit, and the `Events` block in `kubectl describe` is your first debugging tool.
  - **Break it:** Besides the bad image, give a pod a label, then delete the label with `kubectl label pod web app-` and see what still finds it.
  - **Recall:** Write `kubectl run ... --dry-run=client -o yaml` and name five fields of a pod spec without looking.
  - **Log in `notes/mistakes.md`:** The exact error text (`ImagePullBackOff`, `ErrImagePull`) and the event line that explained it.
  - **Next:** A deleted bare pod stays gone, which is the problem Day 3's Deployment solves.
- **Tutorial (optional):** [Viewing Pods and Nodes](https://kubernetes.io/docs/tutorials/kubernetes-basics/explore/explore-intro/). Go to: Troubleshooting with kubectl. Why: a guided walk-through of get, describe, logs and exec on a throwaway cluster, so you can practise without touching lab-k3s. About 15 min.

### Do
1. Run a pod the quick way, then inspect it:
   ```bash
   kubectl run web --image=docker.io/library/nginx:stable
   kubectl get pods -o wide
   kubectl describe pod web
   kubectl logs web
   kubectl exec -it web -- sh
   ```
2. Generate YAML instead of writing it from nothing, saving it in the repo, then edit and apply it:
   ```bash
   mkdir -p ~/k8s-lab/phase-01-foundations/week-01/pods && cd ~/k8s-lab
   kubectl run web2 --image=docker.io/library/nginx:stable --dry-run=client -o yaml > phase-01-foundations/week-01/pods/web2.yaml
   kubectl apply -f phase-01-foundations/week-01/pods/web2.yaml
   ```
3. Use the bridge from Podman: run a container with `podman`, run `podman kube generate <name> > phase-01-foundations/week-01/pods/from-podman.yaml`, read the YAML it produces, strip it down to the essentials, and apply it to the cluster. You can also try the reverse with `podman kube play`.
4. Use `kubectl explain pod.spec.containers` to read the built-in API docs for any field.
5. Add a label to a pod, then filter with `kubectl get pods -l app=web`.
6. Create a namespace called `lab` and run a pod in it with `-n lab`.
7. Break it on purpose: use an image name that doesn't exist and watch the pod go to `ImagePullBackOff`. Find the reason in the `Events` section of `kubectl describe`.
8. Commit. Fix the bad image name in your saved YAML (or delete that file) so the repo holds only working manifests, then:
   ```bash
   git add phase-01-foundations/week-01/ && git commit -m "feat(week-01): first pods from generated yaml" && git push
   ```

:::note
Images you build in Podman are not visible to K3s, which has its own containerd image store. Pull from a registry, or import with `podman save` and `sudo k3s ctr images import`.
:::

### Check yourself
- What is the difference between `kubectl create` and `kubectl apply`?
- What happens to a bare pod when you delete it?

Docs: pods labels ns qref dbgpod podgen

## Day 3: Deployments and rolling updates
Goal: Understand that you tell Kubernetes what you want, not how to do it, and that it keeps reality matching your wish. Almost everything else in Kubernetes is built on that one idea.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The links at the bottom are extra, for later, and nothing here depends on them.
:::

### Learn (25 min)

#### The problem: pods are mortal
On Day 2 you ran a bare pod and deleted it. It was gone, and nothing brought it back. That is fine for an experiment, but it is no good for a website. Real machines crash, get rebooted and run out of memory, and when that happens a real app needs a new copy to appear without you noticing.

So you need something that watches your pods and replaces the dead ones. That something is built from two objects, one on top of the other.

#### The pizza shop
Picture a pizza shop.
- A **Pod** is one cook. Cooks get sick, go home, or burn the kitchen down. Any cook can be replaced by an identical one.
- A **ReplicaSet** is the shift supervisor. Their only job: "I must have exactly 3 cooks on shift." They count the cooks every few seconds. Two cooks? Hire one. Four? Send one home. They don't care *which* cook, only the number.
- A **Deployment** is the manager with the order sheet. The sheet says "3 cooks, using recipe v1". When you want to change the recipe, the manager doesn't close the shop. They hire a *new* supervisor for recipe v2, move cooks across one at a time, then retire the old supervisor. The shop never goes dark.

You only ever talk to the manager (the Deployment). You change the order sheet, and the layers below sort themselves out.

```text The chain
Deployment "web"            you create this: the order sheet
  └─ ReplicaSet web-7c5d…   the Deployment creates this: counts pods
       ├─ Pod web-7c5d…-x2k8p     the ReplicaSet creates these
       ├─ Pod web-7c5d…-m9q4t
       └─ Pod web-7c5d…-b6w1z
```

Where the pizza shop breaks down: real cooks don't get replaced by identical clones in two seconds. Pods do, and that is the whole point.

#### Declarative: say where you want to end up
There are two ways to give directions.
- **Imperative** is turn-by-turn: "start a pod. Now start another. Now delete that one." You do the steps.
- **Declarative** is a destination: "I want 3 pods running nginx." Kubernetes works out the steps.

A Deployment is declarative. You don't say "start three pods". You say "there should be three" and write that in a file. After that, Kubernetes owns the problem.

#### How it keeps its promise: the loop
Inside Kubernetes are small programs called **controllers**. Each one runs this loop forever:

1. Look at what you asked for (the *desired state*: "3 pods").
2. Look at what actually exists (the *actual state*: "2 pods, one just died").
3. If they differ, do the smallest thing that closes the gap (create 1 pod).
4. Go back to step 1.

That is the supervisor counting cooks. It isn't a one-off script that fires when something breaks. It is a loop that never stops, so it also fixes things nobody told it about. You will see this loop fix things in the next hour.

#### Labels and selectors: how the supervisor knows which cooks are theirs
A **label** is a sticky note on an object, such as `app: web`. You choose the words. A **selector** is a question: "everyone wearing the sticky note `app: web`".

The ReplicaSet's counting rule is "count the pods that match my selector". When it needs to create a pod it uses a *template*, which is a blueprint for new pods that includes the sticky notes new pods will wear. So the same label appears in two places in your file:
- `selector.matchLabels`: who I count.
- `template.metadata.labels`: what sticky note new pods get.

They must match. If they didn't, the supervisor would hire a cook, fail to see them (wrong sticky note), conclude "I still have zero cooks" and hire again, forever. Kubernetes refuses a file where they disagree, and you will see that error later today.

#### Reading the file, line by line
This is the Deployment you will type in a moment. Read every comment now.

```yaml deployment.yaml, annotated
apiVersion: apps/v1        # which part of the Kubernetes API this object belongs to
kind: Deployment           # what sort of object: the manager with the order sheet
metadata:
  name: web                # this object's name; must be unique among Deployments
spec:                      # "spec" = the specification = what you WANT
  replicas: 3              # how many pods: the "3 cooks"
  selector:
    matchLabels:
      app: web             # "count pods wearing the sticky note app=web"
  template:                # the blueprint used whenever a new pod is needed
    metadata:
      labels:
        app: web           # new pods get this sticky note (must match the selector)
    spec:                  # this inner spec describes the POD
      containers:
        - name: nginx      # a name for the container inside the pod
          image: docker.io/library/nginx:stable   # which container image to run
          ports:
            - containerPort: 80    # documentation: nginx listens on port 80
```

Two things to notice. First, a Deployment's `spec` has a pod's whole `spec` nested inside `template`. A Deployment is "a pod blueprint plus a number". Second, YAML cares about spaces: indent with spaces, never tabs, and children are indented under parents.

#### Rolling updates: changing the recipe without closing the shop
Suppose you change the image from `nginx:stable` to `nginx:1.27`. The Deployment does not kill all three pods and start three new ones, because the site would be down in between. Instead:

1. It creates a **new ReplicaSet** for the new recipe, starting at 0 pods.
2. It adds one new pod.
3. Only when that new pod is *Ready* does it remove one old pod.
4. Repeat until all 3 are new. The old ReplicaSet is kept at 0 pods, not deleted.

By default it may run up to 25% extra pods during the swap and may not take away any old pod until a new one is ready (for 3 replicas this means: at most 1 extra, and never fewer than 3 serving). That is why a *bad* update is harmless. If the new pod can never become Ready, the old pods are never removed, and your site keeps serving. Step 6 below makes you watch this happen.

The old ReplicaSet being kept is also what makes **rollback** instant: "undo" just means "scale the old supervisor back up and the new one down".

#### Words you just met

| Word | Plain meaning |
|---|---|
| Pod | One running copy of your app (one cook) |
| ReplicaSet | Keeps exactly N matching pods alive (the supervisor) |
| Deployment | Owns ReplicaSets so you can update and roll back (the manager) |
| Controller | A loop that compares what you asked for with what exists, and fixes the difference |
| Label | A key=value sticky note on an object |
| Selector | A question that finds objects by their labels |
| Rollout | One update of a Deployment from an old pod blueprint to a new one |
| Revision | A numbered snapshot of the blueprint, used for rollback |

### Do
Each step says what to type, what you should see, and what it means. Your pod names will have different random letters from the ones shown here. That is normal.

You will want **two terminals** open on the server for a few steps. Call them Terminal A and Terminal B.

1. **Clear out Day 2.** A ReplicaSet counts *any* pod with its sticky note, including leftover bare pods you made yesterday, and would adopt them. Remove them first so the numbers today make sense:
   ```bash
   kubectl delete pod web web2 --ignore-not-found
   kubectl get pods
   ```
   You should see `No resources found in default namespace.` (Pods you made in the `lab` namespace are separate and can stay.)

2. **Type the Deployment from the annotated version above.** Do not paste it. The typing is what teaches you where the indentation goes. Save it as `~/k8s-lab/phase-01-foundations/week-01/web/deployment.yaml` (create the folder first with `mkdir -p`), leave out the comments if you like, then apply it:
   ```bash
   cd ~/k8s-lab
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   ```
   You should see `deployment.apps/web created`. If you see an error about `mapping values` or `did not find expected key`, your indentation is off: compare your spaces to the annotated version line by line.

3. **Look at the whole chain:**
   ```bash
   kubectl get deploy,rs,pods
   ```
   You should see something like this (wait a few seconds if a pod says `ContainerCreating`):
   ```text Expected output, roughly
   NAME                  READY   UP-TO-DATE   AVAILABLE   AGE
   deployment.apps/web   3/3     3            3           20s

   NAME                            DESIRED   CURRENT   READY   AGE
   replicaset.apps/web-7c5ddbdf54  3         3         3       20s

   NAME                      READY   STATUS    RESTARTS   AGE
   pod/web-7c5ddbdf54-b6w1z  1/1     Running   0          20s
   pod/web-7c5ddbdf54-m9q4t  1/1     Running   0          20s
   pod/web-7c5ddbdf54-x2k8p  1/1     Running   0          20s
   ```
   How to read it: the Deployment is `web`. It created ReplicaSet `web-7c5ddbdf54`, which is the Deployment's name plus a fingerprint of the pod blueprint. That ReplicaSet created three pods, named *ReplicaSet name + random letters*. So you can read any pod's name backwards to find its owner. `3/3` means 3 ready out of 3 wanted.

4. **Kill a pod and watch the loop.** In Terminal A start a live view (stop it later with `Ctrl+C`):
   ```bash
   kubectl get pods -w
   ```
   In Terminal B, delete one pod (use one of *your* pod names):
   ```bash
   kubectl delete pod web-7c5ddbdf54-x2k8p
   ```
   In Terminal A you should see the old pod go `Terminating` and a brand-new pod with a different name appear, go `ContainerCreating`, then `Running`, within a few seconds.

   This is the controller loop. Desired state was 3; actual state dropped to 2; the ReplicaSet created one pod to close the gap. Nobody told it to. Stop the watch with `Ctrl+C`.

5. **Change the count two ways, and see them fight.**
   First the quick way, directly on the live cluster:
   ```bash
   kubectl scale deploy/web --replicas=5
   kubectl get pods
   ```
   You should see 5 pods. Now apply your file again, which still says `replicas: 3`:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   kubectl get pods
   ```
   Two pods go `Terminating` and you are back to 3. `kubectl scale` changed only the live cluster, not your file, so the file overruled it the next time you applied it.

   The lesson, which this whole course is built on: **the file in git is the truth; the cluster is just where it is currently running.** If you want a change to last, change the file and apply it. Quick `kubectl` edits are fine for experiments, but they are lost the next time the file is applied.

6. **Roll out a new version.** Keep Terminal A running `kubectl get pods -w`, then in Terminal B:
   ```bash
   kubectl set image deploy/web nginx=docker.io/library/nginx:1.27
   kubectl rollout status deploy/web
   ```
   Read the command: *in Deployment web, set the container named `nginx` to this image.* The part before `=` is the container `name:` from your file, not the word "image". In Terminal A you should see a new pod appear, then an old one terminate, repeating until all three are new. `rollout status` ends with `deployment "web" successfully rolled out`.

   Then look at the ReplicaSets:
   ```bash
   kubectl get rs
   ```
   You should see two: a new one with 3 pods, and the old one with `DESIRED 0`. The old supervisor is sitting idle, kept so you can roll back.

   Notice what just happened: the cluster now runs `1.27` but your file still says `stable`. The cluster has **drifted** from the file. Step 9 fixes that.

7. **Break it: roll out a bad version.** This is the experiment that shows why rolling updates are safe.
   ```bash
   kubectl set image deploy/web nginx=docker.io/library/nginx:no-such-tag
   kubectl get pods
   ```
   After a few seconds you should see **four** pods: three old ones `Running` and one new one in `ErrImagePull`, then `ImagePullBackOff`:
   ```text Expected output, roughly
   NAME                   READY   STATUS             RESTARTS   AGE
   web-5d8b7c6f9-4kz2p    0/1     ImagePullBackOff   0          25s
   web-7c5ddbdf54-b6w1z   1/1     Running            0          6m
   web-7c5ddbdf54-m9q4t   1/1     Running            0          6m
   web-7c5ddbdf54-q7r3d   1/1     Running            0          6m
   ```
   Find out why the new pod is stuck. Use the name of *your* broken pod:
   ```bash
   kubectl describe pod web-5d8b7c6f9-4kz2p
   ```
   Scroll to the **Events** section at the bottom. You should see lines like `Failed to pull image ... not found` and `Back-off pulling image`. The tag does not exist, so the image cannot be downloaded. Events are where Kubernetes tells you what went wrong, and you will read them every time something breaks.

   Why did your site stay up? Kubernetes had one new pod that never became Ready, so by the rule in "Rolling updates" above it was not allowed to remove any old pod. Three healthy pods were serving the whole time.

   Now recover:
   ```bash
   kubectl rollout undo deploy/web
   kubectl get pods
   ```
   You should see `deployment.apps/web rolled back`, and the broken pod disappears.

8. **Read the history.**
   ```bash
   kubectl rollout history deploy/web
   ```
   You should see a table of revisions, something like `1`, `3`, `4`. The `CHANGE-CAUSE` column probably says `<none>`; that is fine, it only fills in if you annotate the change yourself. Why does it skip 2? Each rollout or rollback gets the next number, and when you roll back to an old blueprint it is renumbered as the newest (here 4), replacing its old entry. You are now running the `1.27` blueprint again, because that was the last good one before the bad tag.

9. **Break it once more: a selector that doesn't match.** Edit `deployment.yaml` and change *only* the label under `template.metadata.labels` from `app: web` to `app: webb`. Apply it:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   ```
   You should get an error similar to ``The Deployment "web" is invalid: spec.template.metadata.labels: Invalid value ... `selector` does not match template `labels` ``. This is the "supervisor can't see the cooks they hire" problem from earlier, caught before anything runs. Change `webb` back to `web`.

10. **Commit: make the file tell the truth.** Right now the cluster runs `1.27` with 3 replicas, but you want the repo to say `replicas: 2` and the plain `stable` image. Edit the file so it says exactly that, apply it, check it, and commit:
    ```bash
    cd ~/k8s-lab
    kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
    kubectl get deploy web
    git add phase-01-foundations/week-01/web
    git commit -m "feat(week-01): web deployment with rolling update"
    git push
    ```
    `kubectl get deploy web` should show `2/2`. Also add two lines to `notes/mistakes.md`: anything that surprised you, and whether you were tempted to use `kubectl scale` instead of editing the file.

### Check yourself
Try to answer each one out loud before opening the answer.

:::details Why do the old pods keep running when a rollout fails?
A Deployment is not allowed to remove an old pod until a new pod is Ready. A pod that can't pull its image never becomes Ready, so the swap never advances and the old pods are never removed.
:::

:::details What would happen if the selector didn't match the pod template's labels?
Kubernetes rejects the file with an error, because a ReplicaSet created from it could never count its own pods and would keep creating new ones. You saw this in step 9.
:::

:::details I ran `kubectl scale` and then re-applied my file, and the count went back. Why?
`scale` changed only the live cluster. `apply` makes the cluster match the file, so the file's number won. Edit the file if you want the change to stay.
:::

:::details Can you say the controller loop in four steps, with no notes?
Look at desired state. Look at actual state. If they differ, do the smallest thing to close the gap. Repeat forever.
:::

### Extra reading (optional, not needed to finish today)
- The official page on [Deployments](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/) is a good reference *after* today. It is long and dense, so don't start there.
- The optional [Performing a Rolling Update](https://kubernetes.io/docs/tutorials/kubernetes-basics/update/update-intro/) tutorial runs on Kubernetes' own browser-based sandbox, so you can see the same idea with no cluster of your own.

Docs: deploy rs objs labels rollout

## Day 4: Services and Ingress
Goal: Reach your app from inside the cluster by name, and from your network through a hostname.

### Learn (25 min)
- Pods are disposable and their IPs change, so a Service gives a stable name and virtual IP in front of a set of pods, chosen by label selector.
- Service types: ClusterIP (internal), NodePort (a port on the host), LoadBalancer (K3s handles this with its built-in ServiceLB).
- Ingress: HTTP routing by hostname and path. K3s ships Traefik as the ingress controller.
- Cluster DNS: services resolve as `name.namespace.svc.cluster.local`.
- **How to learn this:**
  - **Anchor:** A Service is a label selector that becomes a list of endpoints; an Ingress is routing rules that Traefik reads and turns into proxy config.
  - **Break it:** Beyond the selector break in step 7, set `targetPort` to the wrong number and compare the symptom (connection refused or 502) with the empty-endpoints 503.
  - **Recall:** On paper, trace a browser request to a pod hop by hop (DNS, node port, Traefik, Service, pod) with no notes.
  - **Log in `notes/mistakes.md`:** Each symptom with the hop it pointed at, for example "503, empty endpoints, selector typo".
  - **Next:** Day 5 adds probes, and a failing readiness probe removes a pod from exactly the endpoints list you inspected today.
- **Tutorial (optional):** [Using a Service to Expose Your App](https://kubernetes.io/docs/tutorials/kubernetes-basics/expose/expose-intro/). Go to: Step 1: Creating a new Service. Why: a different angle on how labels tie a Service to its pods, on a fresh cluster. About 10 min.

### Do
1. Write a ClusterIP Service for your Day 3 Deployment, saved as `phase-01-foundations/week-01/web/service.yaml`. Check that `kubectl get endpoints web` lists the pod IPs.
2. Test it from inside the cluster with a throwaway pod:
   ```bash
   kubectl run tmp --rm -it --image=docker.io/curlimages/curl --restart=Never -- curl http://web
   ```
3. Change the Service to NodePort and reach it from your desktop. Open the port in firewalld first, since NodePorts live in the 30000 to 32767 range.
4. Open HTTP and HTTPS on the host:
   ```bash
   sudo firewall-cmd --permanent --add-service=http --add-service=https
   sudo firewall-cmd --reload
   ```
5. Write an Ingress with a host rule such as `web.lab.test` pointing at your Service, saved as `phase-01-foundations/week-01/web/ingress.yaml`. Add that name to `/etc/hosts` on your desktop, pointing at the server IP, and browse to it.
6. Add a second Deployment and Service (in `phase-01-foundations/week-01/web2/`) and route a second hostname (or a path) to it through the same Ingress.
7. Break it: change the Service selector label so it matches nothing. Look at the empty endpoints and work out why you get a 503 or 404.
8. Commit. Put the selector back, set the Service type back to ClusterIP, re-apply, and check `kubectl get endpoints web` is populated again. Then:
   ```bash
   cd ~/k8s-lab
   git add phase-01-foundations/week-01 && git commit -m "feat(week-01): nginx deployment and service with ingress" && git push
   ```

:::details
```text service.yaml and ingress.yaml
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
  ports:
    - port: 80
      targetPort: 80
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web
spec:
  rules:
    - host: web.lab.test
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: web
                port:
                  number: 80
```
:::

### Check yourself
- What does a Service do that a pod IP can't?
- Which component actually receives your browser's request, and where does it send it?

Docs: svc ing dns k3snet dbgsvc

## Day 5: Config, Secrets, limits and probes
Goal: Make an app configurable and self-healing, and see how Kubernetes enforces resource limits.

### Learn (25 min)
- ConfigMaps hold plain configuration. Secrets hold sensitive values, but they are only base64-encoded by default, not encrypted, so treat them as sensitive and never commit real ones to git.
- Both can be injected as environment variables or mounted as files.
- Requests are what the scheduler reserves. Limits are the cap the kernel enforces.
- Liveness probes restart a stuck container. Readiness probes keep traffic away until it's ready.
- **How to learn this:**
  - **Anchor:** Requests are for the scheduler, limits are for the kernel, readiness controls traffic and liveness controls restarts.
  - **Break it:** Trigger one `OOMKilled`, one `Pending` from an oversized request, and one restart loop from a bad liveness path. Read `Last State` and the events for each.
  - **Recall:** Say out loud which probe removes a pod from a Service and which restarts it, then which of env vars and mounted files update live.
  - **Log in `notes/mistakes.md`:** Each failure's status word and the one field that caused it.
  - **Next:** Day 6 moves to data that must survive all these restarts.
- **Tutorial (optional):** [Configure Liveness, Readiness and Startup Probes](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/). Go to: Define a liveness command, then Define readiness probes. Why: small self-contained pod examples that show each probe type failing and recovering. About 20 min.

### Do
1. Save a custom `index.html` as `phase-01-foundations/week-01/web/index.html`, put it in a ConfigMap and mount it into your nginx pods at `/usr/share/nginx/html`. Edit the ConfigMap, then see how long the change takes to appear.
2. Create a Secret with `kubectl create secret generic`, expose it to a pod as an environment variable, and decode it with `kubectl get secret -o yaml` plus `base64 -d` to see how thin the protection is.
3. Add CPU and memory requests and limits to your Deployment.
4. Set the memory limit too low for a memory-hungry process until the pod is `OOMKilled`. Find the reason in `kubectl describe pod` (look for `Last State`).
5. Set a CPU request larger than your node has and watch pods sit in `Pending`. Read the scheduling event.
6. Add a readiness probe and a liveness probe on `/`. Point the liveness probe at a path that doesn't exist and watch the restart count climb.
7. Run `kubectl top pods` (metrics-server is built into K3s) to see real usage.
8. Commit. Restore `web/deployment.yaml` to a working state (sensible limits, a request that fits the node, both probes on `/`), apply it, and save the ConfigMap as a manifest. Do not save the Secret: it was created with `kubectl` on purpose, and `*-secret.yaml` is in `.gitignore` as a second guard.
   ```bash
   cd ~/k8s-lab
   kubectl create configmap web-html --from-file=phase-01-foundations/week-01/web/index.html --dry-run=client -o yaml > phase-01-foundations/week-01/web/configmap.yaml
   git add phase-01-foundations/week-01/web && git status
   git commit -m "feat(week-01): web config, limits and probes" && git push
   ```

:::details
```text The container part of the Deployment
kubectl create configmap web-html --from-file=index.html
kubectl create secret generic web-secret --from-literal=API_KEY=change-me

# spec.template.spec in deployment.yaml
containers:
  - name: nginx
    image: docker.io/library/nginx:stable
    env:
      - name: API_KEY
        valueFrom:
          secretKeyRef: {name: web-secret, key: API_KEY}
    resources:
      requests: {cpu: 50m, memory: 64Mi}
      limits: {memory: 128Mi}
    readinessProbe:
      httpGet: {path: /, port: 80}
      periodSeconds: 5
    livenessProbe:
      httpGet: {path: /, port: 80}
      initialDelaySeconds: 5
      periodSeconds: 10
    volumeMounts:
      - {name: html, mountPath: /usr/share/nginx/html}
volumes:
  - name: html
    configMap: {name: web-html}
```
:::

### Check yourself
- Why can editing a Secret or ConfigMap not update an environment variable in a running pod?
- What's the difference between a pod being `Pending` and `CrashLoopBackOff`?

Docs: cm sec res probes

## Day 6: Persistent storage and a database
Goal: Run a stateful app and prove its data survives the pod being destroyed.

### Learn (25 min)
- Container filesystems are ephemeral, so data you want to keep needs a volume.
- PersistentVolumeClaim (PVC): a request for storage. PersistentVolume (PV): the storage that satisfies it. StorageClass: how storage is provisioned.
- K3s includes the local-path provisioner as the default StorageClass, which creates directories on the node's disk. It's simple and fine for a lab, but it isn't replicated.
- A reclaim policy of `Delete` means deleting the PVC deletes the data.
- **How to learn this:**
  - **Anchor:** Container storage is disposable; a PersistentVolumeClaim ties data to a claim, not to a pod.
  - **Break it:** Delete the pod and check the row survives; then delete the Deployment and PVC and look in `/var/lib/rancher/k3s/storage/` to see the data go.
  - **Recall:** Write a PVC and the volume mount for a database from memory, then name the access mode and reclaim policy you got.
  - **Log in `notes/mistakes.md`:** Anything that stayed `Pending` and the reason local-path gave.
  - **Next:** Day 7 combines every object from this week into one app you can rebuild from git.
- **Tutorial (optional):** [Run a Single-Instance Stateful Application](https://kubernetes.io/docs/tasks/run-application/run-single-instance-stateful-application/). Go to: Deploy MySQL, then Accessing the MySQL instance. Why: the official walk-through of a MySQL Deployment with a PersistentVolumeClaim, to compare with your own database. About 20 min.

### Do
1. Run `kubectl get storageclass` and note the default.
2. Write a PVC requesting 1Gi, saved as `phase-01-foundations/week-01/db/pvc.yaml`, and apply it. Note that it may stay `Pending` until a pod uses it, which is normal with local-path.
3. Write a Deployment (1 replica) for PostgreSQL or MariaDB, saved as `phase-01-foundations/week-01/db/deployment.yaml`. Take the password from a Secret, and mount the PVC at the database's data directory.
4. Create a table and insert a row with `kubectl exec`.
5. Delete the pod. When the replacement starts, confirm your row is still there.
6. Find where the data lives on the host disk under `/var/lib/rancher/k3s/storage/`.
7. Delete the Deployment and PVC, then check that the data directory is gone. This is the reclaim policy in action.
8. Commit. Create the Secret with `kubectl` only, never as a file, then check `git status` lists no password before you commit:
   ```bash
   cd ~/k8s-lab
   git add phase-01-foundations/week-01/db && git status
   git commit -m "feat(week-01): postgres with a persistent volume claim" && git push
   ```

:::details
```text PostgreSQL with a PVC and a Secret
kubectl create secret generic db-secret --from-literal=POSTGRES_PASSWORD=change-me

apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: db-data}
spec:
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 1Gi}}
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: db}
spec:
  replicas: 1
  strategy: {type: Recreate}     # never two pods on one volume
  selector: {matchLabels: {app: db}}
  template:
    metadata: {labels: {app: db}}
    spec:
      containers:
        - name: postgres
          image: docker.io/library/postgres:17
          envFrom: [{secretRef: {name: db-secret}}]
          env: [{name: PGDATA, value: /var/lib/postgresql/data/pgdata}]
          volumeMounts: [{name: data, mountPath: /var/lib/postgresql/data}]
      volumes:
        - name: data
          persistentVolumeClaim: {claimName: db-data}

# then:
kubectl exec -it deploy/db -- psql -U postgres -c "create table t(x int); insert into t values (1);"
kubectl delete pod -l app=db
kubectl exec -it deploy/db -- psql -U postgres -c "select * from t;"
```
:::

:::note
If you want a preview of what's next, read about StatefulSets, which exist for exactly this kind of workload.
:::

### Check yourself
- Why can't you safely run 3 replicas of this database Deployment against one local-path volume?
- What would you need before this setup was safe for data you care about? (Think backups.)

Docs: pv sc k3sst sts

## Day 7: Mini project, rebuild and review
Goal: Combine everything into one small app, then prove you can destroy the cluster and rebuild it from git. Allow about 2 hours.

### Learn (15 min)
- This project is the proof that you can build, break and rebuild with nothing but the repo. The `k8s-lab` repo you created on Day 0 is what makes the rebuild possible: anything not committed is gone after the wipe.
- Every object you have met this week appears again here, so each one you cannot explain is the next thing to revise.
- **How to learn this:**
  - **Anchor:** The week's objects are one chain: Deployment, Service, Ingress, config, storage. Each one exists because the previous one has a gap.
  - **Break it:** Delete the app pod, then the database pod, and watch the recovery. Wipe K3s and rebuild from the repo, noting every manual fix you needed.
  - **Recall:** Without notes, explain what happens between `kubectl apply -f deployment.yaml` and a container starting.
  - **Log in `notes/mistakes.md`:** Every step the rebuild needed that was not in git; each is a gap in the repo.
  - **Next:** Week 2 starts with everyday git on the commits you have just made, then branches, bisect and the tools that speed you up.

### Do
1. Pick a small app with a database. Good options are a wiki, a link shortener, or a simple note-taking app that publishes a container image.
2. Deploy it using what you've learned: a Deployment, a database with a PVC, a Secret for credentials, a ConfigMap for settings, a Service, an Ingress with a hostname, and probes and resource limits on every container.
3. Organise the manifests in the `k8s-lab` repo under `phase-01-foundations/week-01/project/`, one folder per app, and add a `kustomization.yaml` so a single `kubectl apply -k .` deploys everything. Kustomize is built into `kubectl`.
   ```yaml kustomization.yaml
   resources:
     - db-pvc.yaml
     - db.yaml
     - app-config.yaml
     - app.yaml
     - service.yaml
     - ingress.yaml
   ```
4. Keep any real Secret out of git. Create it by hand or with a script that isn't committed (`create-secrets.sh` is not in `.gitignore`, so add it there before you write it).
5. Commit and push the project, then check from a fresh clone that everything the rebuild needs is in it:
   ```bash
   cd ~/k8s-lab
   echo 'create-secrets.sh' >> .gitignore
   git add .gitignore phase-01-foundations/week-01/project && git status
   git commit -m "feat(week-01): app and database project with kustomize" && git push
   git clone git@github.com:you/k8s-lab.git /tmp/k8s-lab-check && ls /tmp/k8s-lab-check/phase-01-foundations/week-01/project
   ```
6. Tear down the cluster, reinstall K3s, and redeploy from the fresh clone. Time how long it takes.
   ```bash
   sudo /usr/local/bin/k3s-uninstall.sh
   curl -sfL https://get.k3s.io | sudo sh -
   mkdir -p ~/.kube && sudo cp /etc/rancher/k3s/k3s.yaml ~/.kube/config && sudo chown $USER ~/.kube/config
   ~/k8s-lab/phase-01-foundations/week-01/project/create-secrets.sh   # not committed
   kubectl apply -k /tmp/k8s-lab-check/phase-01-foundations/week-01/project
   ```
7. Kill the app pod and the database pod separately and confirm the app recovers.
8. Commit. Write the rebuild time and every manual fix it needed into `notes/week-01.md` and `notes/mistakes.md`, then:
   ```bash
   cd ~/k8s-lab
   git add notes && git commit -m "notes: week 1 rebuild time and gaps" && git push
   ```

:::note
**Review.** Without looking at your notes, explain in your own words what happens between running `kubectl apply -f deployment.yaml` and a container starting. You should be able to name the API server, the datastore, the controller manager, the scheduler, the kubelet and containerd. If you can, the week has done its job.
:::

### What comes next
- Helm for packaging and installing third-party apps.
- A second node, so you can see scheduling, node failure and drains for real.
- Monitoring with Prometheus and Grafana, then GitOps with Argo CD or Flux.
- When all that feels natural, the multi-node kubeadm lab.

Docs: kust k3sun gbook
