# Installing Dormer

[What Dormer is](README.md)

## What you will get

| Application | What it gives you | Cozystack | Any Kubernetes | Your own computer |
|---|---|---|---|---|
| Dormer | The site, in English and Russian, on a host of your own | yes | yes | with Docker or [kind](https://kind.sigs.k8s.io) |

This version has one story, Bull in the Heather: a Sonic Youth song, the racehorse it was named after, and his father. The story, the pictures and the search are in the image, so your Dormer does not depend on ours. Two things come from elsewhere: the fonts from Google Fonts, and the song from YouTube when a reader starts it. Without the first, a reader sees the fonts of the system.

## In Cozystack

### What you need

- Cozystack 1.7.1 or later, the first release whose `cozypkg` checks the signature of a repository.
- For connecting it, administrator access to the Cozystack cluster, and the command `flux`, which `cozypkg` calls. The [Flux documentation](https://fluxcd.io/flux/installation/#install-the-flux-cli) says how to install it. For ordering, the kubeconfig of a tenant or the role `super-admin` in it. The role `admin` covers only the applications that come with Cozystack.
- In the tenant's quota, 0.2 CPU and 128 MiB of memory. The site keeps nothing on disk.

### Get cozypkg

Linux, amd64 (for arm64 replace `amd64` in all names):

```bash
curl -fsSLO https://github.com/cozystack/cozystack/releases/download/v1.8.1/cozypkg-linux-amd64.tar.gz
curl -fsSLO https://github.com/cozystack/cozystack/releases/download/v1.8.1/cozypkg-checksums.txt
sha256sum --check --ignore-missing cozypkg-checksums.txt
tar -xzf cozypkg-linux-amd64.tar.gz cozypkg
sudo install cozypkg /usr/local/bin/
```

macOS, Apple silicon (for Intel replace `arm64` with `amd64`):

```bash
curl -fsSLO https://github.com/cozystack/cozystack/releases/download/v1.8.1/cozypkg-darwin-arm64.tar.gz
curl -fsSLO https://github.com/cozystack/cozystack/releases/download/v1.8.1/cozypkg-checksums.txt
shasum -a 256 --check --ignore-missing cozypkg-checksums.txt
tar -xzf cozypkg-darwin-arm64.tar.gz cozypkg
sudo install cozypkg /usr/local/bin/
```

### Administrator: connect the repository

```bash
cozypkg tap oci://ghcr.io/sankofa-media/dormer/catalog:v0.1.0
```

This registers the repository. Then create a `Package`, which offers the application to the tenants:

```bash
kubectl apply -f - <<EOF
apiVersion: cozystack.io/v1alpha1
kind: Package
metadata:
  name: dormer.apps
spec:
  variant: default
EOF
```

`cozypkg add dormer.apps` does the same and asks questions in the terminal: first which variant to take, and there is one, so press Enter.

`cozypkg` 1.8.1 can also ask about packages of the platform itself that this catalog does not need, such as `cozystack.keycloak`, and Enter installs them. If you see such a question, press Ctrl-C: nothing is created before the last answer. The manifest of the `Package` asks nothing.

The application is there when this finds it:

```bash
kubectl get applicationdefinitions dormer
```

The API server of Cozystack then restarts to learn the new kinds, which takes up to three minutes. Until it is done, an order can fail with `no matches for kind`. Wait for it:

```bash
until kubectl api-resources --api-group=apps.cozystack.io 2>/dev/null | grep dormer; do sleep 5; done
kubectl -n cozy-system rollout status deployment/cozystack-api
```

### Tenant: order Dormer

In the dashboard, open **Art and Culture** in the catalog, choose **Dormer**, give it a name and press the button that creates it. All settings have defaults.

The same as a manifest, for a tenant called `example`:

```yaml
apiVersion: apps.cozystack.io/v1alpha1
kind: Dormer
metadata:
  name: demo
  namespace: tenant-example
spec:
  host: dormer.example.org
```

Point the DNS name to the ingress of the tenant. The certificate comes from cert-manager. The address in the pages, in the sitemap and in the feeds is then the one you set.

Without a `host`, Dormer has only a Service, and you open it from your computer:

```bash
kubectl -n tenant-example wait deployment/dormer-demo --for=condition=Available --timeout=5m
kubectl -n tenant-example port-forward service/dormer-demo 8080:80
```

Forwarding a port, here and below, takes the rights of a platform administrator: the roles of a tenant do not include it.

It is then at http://127.0.0.1:8080.

| Setting | Default | Meaning |
|---|---|---|
| `host` | empty | Host name of your Dormer. Empty: only a Service. |
| `tls` | `true` | Ask cert-manager for a certificate for the host. |
| `ingressClassName` | the one of the tenant | Ingress class. |
| `clusterIssuer` | the one of the platform | cert-manager ClusterIssuer. |
| `replicas` | `1` | From 1 to 10. |
| `resources` | 10m and 32Mi, up to 200m and 128Mi | Requests and limits. |
| `image` | the image of this release | An image of your own, [built for `https://dormer.example.org`](#an-image-of-your-own). |

### Update and remove

To update, the administrator runs `cozypkg tap` with the new version. A new story comes with a new version.

A tenant removes an order in the dashboard, or with

```bash
kubectl -n tenant-example delete dormers.apps.cozystack.io demo
```

Nothing stays behind, except the Secret with the certificate if you set a `host`: cert-manager keeps it. The administrator takes the application out of the catalog with

```bash
cozypkg del dormer.apps
cozypkg untap dormer.apps
```

Remove the orders first: afterwards nothing manages them any more.

## On any Kubernetes

You need Helm 3.8 or later.

```bash
helm install dormer oci://ghcr.io/sankofa-media/dormer/charts/dormer --version 0.1.0 \
  --namespace dormer --create-namespace --wait
kubectl -n dormer port-forward service/dormer 8080:80
```

Dormer is then at http://127.0.0.1:8080.

To publish it, you need an ingress controller. This is for one with the class `nginx`, and for cert-manager with a ClusterIssuer called `letsencrypt`:

```bash
helm upgrade dormer oci://ghcr.io/sankofa-media/dormer/charts/dormer --version 0.1.0 \
  --namespace dormer --wait \
  --set host=dormer.example.org --set ingressClassName=nginx --set clusterIssuer=letsencrypt
```

Without cert-manager, add `--set tls=false`, and the site is served over HTTP. The settings are the same as in Cozystack.

`helm uninstall dormer --namespace dormer` removes it. Only the Secret `dormer-tls` with the certificate stays.

## On your own computer

The image is a web server with the site in it:

```bash
docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/sankofa-media/dormer/site:v0.1.0
```

Dormer is then at http://127.0.0.1:8080. Its canonical links and its sitemap name `dormer.example.org`, because the chart is what puts your address there.

With kind, the commands for any Kubernetes work as they are, in a cluster made by `kind create cluster`.

## An image of your own

A clone of this repository is all you need to change the site:

```bash
docker build --build-arg SITE_URL=https://dormer.example.org -t registry.example.org/dormer:mine .
```

Keep `SITE_URL` as it is here: the chart looks for this address in the pages and replaces it with your host. Push the image and set `image` to its name.

## When it does not work

**The Deployment has no pod.** The quota of the namespace is too small. The reason is in the events:

```bash
kubectl -n tenant-example get events --field-selector type=Warning
```

Order it with smaller `resources`, or ask the administrator for more.

**The browser warns about the certificate, or the host doesn't answer.** The certificate is ordered only when the DNS name leads to the ingress. This shows how far it has come:

```bash
kubectl -n tenant-example get certificate,challenge
```

**The links in the pages name `dormer.example.org`, and yours is another host.** The image runs without the chart, or `image` is one that was built for another address. Build it [as above](#an-image-of-your-own).
