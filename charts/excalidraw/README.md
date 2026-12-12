# Excalidraw Helm chart

Deploys the Excalidraw client, the [excalidraw/excalidraw](https://hub.docker.com/r/excalidraw/excalidraw) Docker image, on Kubernetes: a Deployment, a Service and an optional Ingress.

## Install

The chart is not published to a chart repository. Install it from a checkout:

```bash
git clone --depth 1 https://github.com/excalidraw/excalidraw.git
helm install excalidraw ./excalidraw/charts/excalidraw
```

Without an Ingress, reach the client with a port-forward:

```bash
kubectl port-forward svc/excalidraw 8080:80
```

To serve it under your own domain, enable the Ingress. For example on k3s, which ships Traefik:

```yaml
# my-values.yaml
ingress:
  enabled: true
  className: traefik
  hosts:
    - host: draw.example.com
      paths:
        - path: /
          pathType: Prefix
```

```bash
helm install excalidraw ./excalidraw/charts/excalidraw -f my-values.yaml
```

## Values

| Key | Default | Description |
| --- | --- | --- |
| `replicaCount` | `1` | Number of pods |
| `image.repository` | `excalidraw/excalidraw` | Image to run |
| `image.tag` | `""` | Image tag; empty means `latest` |
| `image.digest` | `""` | Image digest (`sha256:...`); when set, the tag is ignored |
| `image.pullPolicy` | `""` | Empty leaves the Kubernetes default |
| `service.type` | `ClusterIP` | Service type |
| `service.port` | `80` | Service port |
| `ingress.enabled` | `false` | Create an Ingress |
| `ingress.className` | `""` | Ingress class, e.g. `traefik` or `nginx` |
| `ingress.hosts` | `excalidraw.local` | Hosts and paths to route |
| `ingress.tls` | `[]` | TLS secrets for the hosts |
| `resources` | `{}` | Container resource requests and limits |

See [values.yaml](./values.yaml) for the rest: annotations, labels, security contexts, image pull secrets and scheduling.

## Good to know

- Only the `latest` image tag is published, so two installs of the same chart version can run different builds. Set `image.digest` to pin one.
- The chart deploys the client only. Backend URLs, such as the collaboration server, are compiled into the image; no chart value can change them. To use your own, build an image and set `image.repository`.
