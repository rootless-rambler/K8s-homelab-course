---
week: 1
phase: 1
title: K3s basics, day by day
short: K3s basics
cluster: lab-k3s
summary: Install K3s on Rocky Linux 10, then work through pods, Deployments, Services, Ingress, config, probes, storage and a small app with a database.
lede: By day 7 you'll have a single-node K3s cluster on Rocky Linux 10 running a small web app with a database, all defined in a git repo you can rebuild from scratch in minutes.
links: labdoc k3s kdocs
---
About 1.5 hours an evening. Assumes you know Linux and Podman, and that K3s goes straight onto the Rocky server as one node. Each day: learn, do, then check yourself.

### Four rules for the week
1. Type every manifest by hand after the first time you see it. Copy-pasting teaches very little.
2. Break things on purpose, then read `kubectl describe` and the pod events to find out why.
3. Commit your manifests to git at the end of each day.
4. Keep the official Kubernetes docs and the K3s docs open as your reference.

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
2. Generate YAML instead of writing it from nothing, then edit and apply it:
   ```bash
   kubectl run web2 --image=docker.io/library/nginx:stable --dry-run=client -o yaml > web2.yaml
   kubectl apply -f web2.yaml
   ```
3. Use the bridge from Podman: run a container with `podman`, run `podman kube generate <name>`, read the YAML it produces, strip it down to the essentials, and apply it to the cluster. You can also try the reverse with `podman kube play`.
4. Use `kubectl explain pod.spec.containers` to read the built-in API docs for any field.
5. Add a label to a pod, then filter with `kubectl get pods -l app=web`.
6. Create a namespace called `lab` and run a pod in it with `-n lab`.
7. Break it on purpose: use an image name that doesn't exist and watch the pod go to `ImagePullBackOff`. Find the reason in the `Events` section of `kubectl describe`.

:::note
Images you build in Podman are not visible to K3s, which has its own containerd image store. Pull from a registry, or import with `podman save` and `sudo k3s ctr images import`.
:::

### Check yourself
- What is the difference between `kubectl create` and `kubectl apply`?
- What happens to a bare pod when you delete it?

Docs: pods labels ns qref dbgpod podgen

## Day 3: Deployments and rolling updates
Goal: Understand that you declare what you want and Kubernetes keeps reality matching it. That idea underpins everything else.

### Learn (20 min)
- Deployment, ReplicaSet and Pod: a Deployment manages ReplicaSets, and a ReplicaSet manages pods.
- Declarative vs imperative: you describe the desired state, and controllers reconcile towards it.
- Rolling updates and rollbacks.
- **How to learn this:**
  - **Anchor:** Deployment owns ReplicaSet owns pods, and controllers reconcile reality towards the spec ([rolling update](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#rolling-update-deployment)).
  - **Break it:** Roll out a bad tag and watch old pods keep serving. Then edit the selector so it no longer matches the template labels and read the rejection.
  - **Recall:** Draw the Deployment, ReplicaSet and pod chain, including how the pod names are built, then check against `kubectl get deploy,rs,pods`.
  - **Log in `notes/mistakes.md`:** Whether you reached for `scale` or edited the YAML, and what happened to the file and the cluster when they disagreed.
  - **Next:** Pod IPs change on every replacement, so Day 4 puts a stable Service in front of them.
- **Tutorial (optional):** [Performing a Rolling Update](https://kubernetes.io/docs/tutorials/kubernetes-basics/update/update-intro/). Go to: Update the version of the app, then Roll back an update. Why: a second guided run of an update and rollback on a fresh cluster. About 15 min.

### Do
1. Write `deployment.yaml` by hand for nginx with 3 replicas, labels `app: web`, and a matching selector. Apply it.
2. Run `kubectl get deploy,rs,pods` and trace how the three objects relate.
3. Delete one pod and watch a replacement appear immediately (`kubectl get pods -w`).
4. Scale with `kubectl scale deploy/web --replicas=5`, then change the replica count in the YAML and re-apply. Notice how the two methods differ.
5. Roll out a new image version with `kubectl set image` and follow it with `kubectl rollout status deploy/web`.
6. Roll out a bad image tag on purpose. The new pods fail while the old ones keep serving. Recover with `kubectl rollout undo deploy/web`.
7. Look at `kubectl rollout history deploy/web`.

:::details
```text deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 3
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: nginx
          image: docker.io/library/nginx:stable
          ports:
            - containerPort: 80
```
:::

### Check yourself
- Why do the old pods keep running when a rollout fails?
- What would happen if the Deployment's selector didn't match its pod template labels?

Docs: deploy rs objs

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
1. Write a ClusterIP Service for your Day 3 Deployment. Check that `kubectl get endpoints web` lists the pod IPs.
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
5. Write an Ingress with a host rule such as `web.lab.test` pointing at your Service. Add that name to `/etc/hosts` on your desktop, pointing at the server IP, and browse to it.
6. Add a second Deployment and Service and route a second hostname (or a path) to it through the same Ingress.
7. Break it: change the Service selector label so it matches nothing. Look at the empty endpoints and work out why you get a 503 or 404.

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
1. Put a custom `index.html` in a ConfigMap and mount it into your nginx pods at `/usr/share/nginx/html`. Edit the ConfigMap, then see how long the change takes to appear.
2. Create a Secret with `kubectl create secret generic`, expose it to a pod as an environment variable, and decode it with `kubectl get secret -o yaml` plus `base64 -d` to see how thin the protection is.
3. Add CPU and memory requests and limits to your Deployment.
4. Set the memory limit too low for a memory-hungry process until the pod is `OOMKilled`. Find the reason in `kubectl describe pod` (look for `Last State`).
5. Set a CPU request larger than your node has and watch pods sit in `Pending`. Read the scheduling event.
6. Add a readiness probe and a liveness probe on `/`. Point the liveness probe at a path that doesn't exist and watch the restart count climb.
7. Run `kubectl top pods` (metrics-server is built into K3s) to see real usage.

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
2. Write a PVC requesting 1Gi and apply it. Note that it may stay `Pending` until a pod uses it, which is normal with local-path.
3. Write a Deployment (1 replica) for PostgreSQL or MariaDB. Take the password from a Secret, and mount the PVC at the database's data directory.
4. Create a table and insert a row with `kubectl exec`.
5. Delete the pod. When the replacement starts, confirm your row is still there.
6. Find where the data lives on the host disk under `/var/lib/rancher/k3s/storage/`.
7. Delete the Deployment and PVC, then check that the data directory is gone. This is the reclaim policy in action.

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
- This project is the proof that you can build, break and rebuild with nothing but the repo.
- Every object you have met this week appears again here, so each one you cannot explain is the next thing to revise.
- **How to learn this:**
  - **Anchor:** The week's objects are one chain: Deployment, Service, Ingress, config, storage. Each one exists because the previous one has a gap.
  - **Break it:** Delete the app pod, then the database pod, and watch the recovery. Wipe K3s and rebuild from the repo, noting every manual fix you needed.
  - **Recall:** Without notes, explain what happens between `kubectl apply -f deployment.yaml` and a container starting.
  - **Log in `notes/mistakes.md`:** Every step the rebuild needed that was not in git; each is a gap in the repo.
  - **Next:** Week 2 puts this work into a proper git repo, so the rebuild becomes one command.

### Do
1. Pick a small app with a database. Good options are a wiki, a link shortener, or a simple note-taking app that publishes a container image.
2. Deploy it using what you've learned: a Deployment, a database with a PVC, a Secret for credentials, a ConfigMap for settings, a Service, an Ingress with a hostname, and probes and resource limits on every container.
3. Organise the manifests in a git repo, one folder per app, and add a `kustomization.yaml` so a single `kubectl apply -k .` deploys everything. Kustomize is built into `kubectl`.
   ```yaml kustomization.yaml
   resources:
     - db-pvc.yaml
     - db.yaml
     - app-config.yaml
     - app.yaml
     - service.yaml
     - ingress.yaml
   ```
4. Keep any real Secret out of git. Create it by hand or with a script that isn't committed.
5. Tear down the cluster, reinstall K3s, and redeploy from the repo. Time how long it takes.
   ```bash
   sudo /usr/local/bin/k3s-uninstall.sh
   curl -sfL https://get.k3s.io | sudo sh -
   mkdir -p ~/.kube && sudo cp /etc/rancher/k3s/k3s.yaml ~/.kube/config && sudo chown $USER ~/.kube/config
   ./create-secrets.sh          # not committed
   kubectl apply -k .
   ```
6. Kill the app pod and the database pod separately and confirm the app recovers.

:::note
**Review.** Without looking at your notes, explain in your own words what happens between running `kubectl apply -f deployment.yaml` and a container starting. You should be able to name the API server, the datastore, the controller manager, the scheduler, the kubelet and containerd. If you can, the week has done its job.
:::

### What comes next
- Helm for packaging and installing third-party apps.
- A second node, so you can see scheduling, node failure and drains for real.
- Monitoring with Prometheus and Grafana, then GitOps with Argo CD or Flux.
- When all that feels natural, the multi-node kubeadm lab.

Docs: kust k3sun gbook
