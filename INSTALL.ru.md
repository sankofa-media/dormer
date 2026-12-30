# Установка Dormer

[Что такое Dormer](README.md)

## Что вы получите

| Приложение | Что оно даёт | Cozystack | Любой Kubernetes | Свой компьютер |
|---|---|---|---|---|
| Dormer | Сайт на английском и русском языках по вашему собственному адресу | да | да | с Docker или [kind](https://kind.sigs.k8s.io) |

В этой версии одна история, Bull in the Heather: о песне Sonic Youth, о скаковом коне, в честь которого она названа, и о его отце. История, иллюстрации и поиск лежат в самом образе, поэтому ваш Dormer не зависит от нашего. С других адресов загружаются только шрифты Google Fonts и песня с YouTube, когда читатель её включает. Если шрифты недоступны, читатель увидит шрифты своей системы.

## В Cozystack

### Что понадобится

- Cozystack 1.7.1 или новее. Это первый релиз, в котором `cozypkg` проверяет подпись репозитория.
- Чтобы подключить репозиторий, нужны права администратора кластера Cozystack и программа `flux`, которую вызывает `cozypkg`. Как её установить, рассказывает [документация Flux](https://fluxcd.io/flux/installation/#install-the-flux-cli). Чтобы заказать приложение, нужен kubeconfig тенанта или роль `super-admin` в нём. Роли `admin` доступны только приложения из состава Cozystack.
- В квоте тенанта нужны 0,2 CPU и 128 МиБ памяти. На диске сайт ничего не хранит.

### Где взять cozypkg

Linux, amd64 (для arm64 замените `amd64` во всех именах):

```bash
curl -fsSLO https://github.com/cozystack/cozystack/releases/download/v1.8.1/cozypkg-linux-amd64.tar.gz
curl -fsSLO https://github.com/cozystack/cozystack/releases/download/v1.8.1/cozypkg-checksums.txt
sha256sum --check --ignore-missing cozypkg-checksums.txt
tar -xzf cozypkg-linux-amd64.tar.gz cozypkg
sudo install cozypkg /usr/local/bin/
```

macOS с процессором Apple (для Intel замените `arm64` на `amd64`):

```bash
curl -fsSLO https://github.com/cozystack/cozystack/releases/download/v1.8.1/cozypkg-darwin-arm64.tar.gz
curl -fsSLO https://github.com/cozystack/cozystack/releases/download/v1.8.1/cozypkg-checksums.txt
shasum -a 256 --check --ignore-missing cozypkg-checksums.txt
tar -xzf cozypkg-darwin-arm64.tar.gz cozypkg
sudo install cozypkg /usr/local/bin/
```

### Администратору: подключить репозиторий

```bash
cozypkg tap oci://ghcr.io/sankofa-media/dormer/catalog:v0.1.0
```

Эта команда подключает репозиторий. Чтобы приложение появилось в каталоге у тенантов, создайте объект `Package`:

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

Команда `cozypkg add dormer.apps` делает то же самое, но задаёт вопросы в терминале. Сначала она спрашивает, какой вариант взять; вариант один, поэтому нажмите Enter.

`cozypkg` 1.8.1 может спросить и о пакетах самой платформы, которые этому каталогу не нужны, например о `cozystack.keycloak`, и по нажатию Enter установит их. Если вы увидели такой вопрос, нажмите Ctrl-C: до последнего ответа ничего не создаётся. С манифестом `Package` вопросов не будет.

Приложение готово к заказу, когда его находит эта команда:

```bash
kubectl get applicationdefinitions dormer
```

После этого API-сервер Cozystack перезапускается, чтобы узнать о новых видах объектов; это занимает до трёх минут. Пока он не закончил, заказ может получить ответ `no matches for kind`. Дождитесь окончания:

```bash
until kubectl api-resources --api-group=apps.cozystack.io 2>/dev/null | grep dormer; do sleep 5; done
kubectl -n cozy-system rollout status deployment/cozystack-api
```

### Тенанту: заказать Dormer

Откройте в каталоге панели категорию **Art and Culture**, выберите **Dormer**, дайте ему имя и нажмите кнопку создания. У всех параметров есть значения по умолчанию.

То же самое манифестом, для тенанта с именем `example`:

```yaml
apiVersion: apps.cozystack.io/v1alpha1
kind: Dormer
metadata:
  name: demo
  namespace: tenant-example
spec:
  host: dormer.example.org
```

Направьте это имя в DNS на ingress тенанта. Сертификат выпустит cert-manager. На страницах, в карте сайта и в лентах будет указан адрес, который вы задали.

Если `host` не задан, у Dormer есть только Service. Откройте его со своего компьютера:

```bash
kubectl -n tenant-example wait deployment/dormer-demo --for=condition=Available --timeout=5m
kubectl -n tenant-example port-forward service/dormer-demo 8080:80
```

Чтобы перенаправить порт, здесь и дальше нужны права администратора платформы: ролям тенанта это не разрешено.

После этого сайт доступен по адресу http://127.0.0.1:8080.

| Параметр | По умолчанию | Что означает |
|---|---|---|
| `host` | пусто | Имя хоста вашего Dormer. Если пусто, создаётся только Service. |
| `tls` | `true` | Запросить у cert-manager сертификат для этого хоста. |
| `ingressClassName` | класс тенанта | Класс Ingress. |
| `clusterIssuer` | тот, что задан на платформе | ClusterIssuer для cert-manager. |
| `replicas` | `1` | От 1 до 10. |
| `resources` | 10m и 32Mi, не больше 200m и 128Mi | Запросы и лимиты. |
| `image` | образ этого релиза | Ваш собственный образ, [собранный для `https://dormer.example.org`](#собственный-образ). |

### Обновить и удалить

Чтобы обновить каталог, администратор выполняет `cozypkg tap` с новой версией. Новые истории появляются с новыми версиями.

Тенант удаляет заказ в панели или командой:

```bash
kubectl -n tenant-example delete dormers.apps.cozystack.io demo
```

После удаления ничего не остаётся, кроме Secret с сертификатом, если был задан `host`: его сохраняет cert-manager. Администратор убирает приложение из каталога так:

```bash
cozypkg del dormer.apps
cozypkg untap dormer.apps
```

Сначала удалите заказы: после этих команд ими уже ничто не управляет.

## В любом Kubernetes

Нужен Helm 3.8 или новее.

```bash
helm install dormer oci://ghcr.io/sankofa-media/dormer/charts/dormer --version 0.1.0 \
  --namespace dormer --create-namespace --wait
kubectl -n dormer port-forward service/dormer 8080:80
```

После этого Dormer доступен по адресу http://127.0.0.1:8080.

Чтобы опубликовать сайт, нужен ingress-контроллер. Эта команда рассчитана на контроллер с классом `nginx` и на cert-manager, в котором есть ClusterIssuer с именем `letsencrypt`:

```bash
helm upgrade dormer oci://ghcr.io/sankofa-media/dormer/charts/dormer --version 0.1.0 \
  --namespace dormer --wait \
  --set host=dormer.example.org --set ingressClassName=nginx --set clusterIssuer=letsencrypt
```

Если cert-manager у вас нет, добавьте `--set tls=false`, и сайт будет работать по HTTP. Параметры те же, что и в Cozystack.

Команда `helm uninstall dormer --namespace dormer` удаляет сайт. Остаётся только Secret `dormer-tls` с сертификатом.

## На своём компьютере

Образ — это веб-сервер вместе с сайтом:

```bash
docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/sankofa-media/dormer/site:v0.1.0
```

После этого Dormer доступен по адресу http://127.0.0.1:8080. В канонических ссылках и карте сайта указан `dormer.example.org`, потому что ваш адрес подставляет чарт.

В kind команды для любого Kubernetes работают без изменений; кластер создаёт команда `kind create cluster`.

## Собственный образ

Чтобы изменить сайт, достаточно клона этого репозитория:

```bash
docker build --build-arg SITE_URL=https://dormer.example.org -t registry.example.org/dormer:mine .
```

Значение `SITE_URL` оставьте таким, как здесь: чарт находит этот адрес на страницах и заменяет его вашим. Отправьте образ в свой реестр и укажите его имя в параметре `image`.

## Если не получается

**У Deployment нет пода.** Квота пространства имён слишком мала. Причина записана в событиях:

```bash
kubectl -n tenant-example get events --field-selector type=Warning
```

Закажите сайт с меньшими `resources` или попросите администратора увеличить квоту.

**Браузер предупреждает о сертификате, или хост не отвечает.** Сертификат выпускается, только когда имя в DNS ведёт на ingress. На каком шаге выпуск, показывает команда:

```bash
kubectl -n tenant-example get certificate,challenge
```

**На страницах указан `dormer.example.org`, а ваш хост другой.** Образ запущен без чарта, или в `image` указан образ, собранный для другого адреса. Соберите его [так, как описано выше](#собственный-образ).
