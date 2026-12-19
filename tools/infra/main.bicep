// Staging on Azure (plan P8.2; spec 12 Hosting, owner input O4). One resource group holds:
//   a container registry for the two images, which CI builds;
//   Key Vault (Premium, RBAC only, purge protection) with an HSM-backed P-256K signing key per lab,
//     usable only by the worker (spec 10.2), and the secrets the apps read by reference;
//   Blob Storage, versioned, with a version-level immutability policy (spec 9.8);
//   PostgreSQL Flexible Server 17;
//   a Container Apps environment with the gateway (the API, the console, and the verifier, each on
//     its own host) and the worker (one replica, no ingress);
//   with operatorEmail, log alert rules that email the operator each alert the worker logs (9.3).
// Deployed twice by .github/workflows/deploy-staging.yml: first with deployApps=false, so the
// registry exists for the images; then with deployApps=true and the images' tags. Custom domains
// are bound once their DNS records exist (bindDomains=true). Nothing secret is in an output.
targetScope = 'resourceGroup'

@description('A short name for this environment; resources are named from it')
@minLength(3)
@maxLength(12)
param name string = 'vcoa-stg'

param location string = resourceGroup().location

@description('The console host, e.g. console.staging.example.com')
param consoleHost string

@description('The verification hosts of the labs this environment serves')
param verifyHosts array

@description('Bind every host with a managed certificate. False until the DNS records exist.')
param bindDomains bool = false

@description('Create the two container apps. False on the first pass, before the images exist.')
param deployApps bool = false

@description('The gateway image, e.g. <registry>.azurecr.io/vcoa-gateway:<git sha>')
param gatewayImage string = ''

@description('The worker image, e.g. <registry>.azurecr.io/vcoa-worker:<git sha>')
param workerImage string = ''

@description('Gateway replicas when idle: 0 saves money in staging; a cold start then takes seconds')
@minValue(0)
param gatewayMinReplicas int = 0

@description('Key Vault key names, one per lab, each an HSM-backed P-256K signing key')
param signerKeys array = []

@description('Days each stored file version is locked against change and deletion: 2557 (7 years) in production. Locking the policy itself is a separate, irreversible step.')
@minValue(1)
param retentionDays int = 1

@description('The worker\'s chains: chain id = RPC URL, comma-separated. Provider URLs can carry keys.')
@secure()
param workerChains string

@description('The verifier\'s RPC endpoints: JSON, chain id to two or more URLs from independent providers')
@secure()
param verifierRpc string

@description('Chain id = the registry\'s deployment block, comma-separated')
param eventsFromBlock string = ''

@description('Chain id = fee cap in gwei, comma-separated')
param feeCapGwei string = ''

@description('Where alerts go: every critical alert within 5 minutes, warnings every 15. Empty: no email.')
param operatorEmail string = ''

param postgresAdminLogin string = 'vcoaadmin'

@secure()
param postgresAdminPassword string

@description('The secret store\'s master key: 64 hexadecimal characters (spec 10.2)')
@secure()
param secretsMasterKey string

var suffix = uniqueString(resourceGroup().id)
var compact = toLower(replace(name, '-', ''))
var allHosts = concat([consoleHost], verifyHosts)
var port = 8787
var certificateNames = [for host in allHosts: take('cert-${replace(host, '.', '-')}', 60)]
// Bound only once the DNS records exist: a domain cannot be added before its TXT record is in place.
var customDomains = [
  for (host, i) in allHosts: {
    name: host
    certificateId: resourceId(
      'Microsoft.App/managedEnvironments/managedCertificates',
      environment.name,
      certificateNames[i]
    )
    bindingType: 'SniEnabled'
  }
]

var roles = {
  acrPull: '7f951dda-4ed3-4680-a7ca-43fe172d538d'
  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  keyVaultCryptoUser: '12338af0-0e69-4776-bea7-57ae8d297424'
  storageBlobDataContributor: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
}

// ---------------------------------------------------------------- identities and registry

resource gatewayIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${name}-id-gateway'
  location: location
}

resource workerIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${name}-id-worker'
  location: location
}

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: '${compact}acr${suffix}'
  location: location
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}

resource gatewayPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, gatewayIdentity.id, roles.acrPull)
  scope: registry
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.acrPull)
    principalId: gatewayIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource workerPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, workerIdentity.id, roles.acrPull)
  scope: registry
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.acrPull)
    principalId: workerIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// ---------------------------------------------------------------- Key Vault

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: '${name}-kv-${take(suffix, 6)}'
  location: location
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'premium' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    enablePurgeProtection: true
    publicNetworkAccess: 'Enabled'
  }
}

// One HSM-backed secp256k1 key per lab, for signing transactions only; it never leaves the HSM.
resource signers 'Microsoft.KeyVault/vaults/keys@2023-07-01' = [
  for key in signerKeys: {
    parent: vault
    name: key
    properties: {
      kty: 'EC-HSM'
      curveName: 'P-256K'
      keyOps: ['sign', 'verify']
    }
  }
]

// Only the worker may sign (spec 10.2).
resource workerSigns 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (key, i) in signerKeys: {
    name: guid(signers[i].id, workerIdentity.id, roles.keyVaultCryptoUser)
    scope: signers[i]
    properties: {
      roleDefinitionId: subscriptionResourceId(
        'Microsoft.Authorization/roleDefinitions',
        roles.keyVaultCryptoUser
      )
      principalId: workerIdentity.properties.principalId
      principalType: 'ServicePrincipal'
    }
  }
]

resource masterKey 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'secrets-master-key'
  properties: { value: secretsMasterKey, contentType: 'hex' }
}

resource databaseUrl 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'database-url'
  properties: {
    value: 'postgresql://${postgresAdminLogin}:${uriComponent(postgresAdminPassword)}@${postgres.properties.fullyQualifiedDomainName}:5432/vcoa?sslmode=verify-full'
  }
}

resource gatewayReadsMasterKey 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(masterKey.id, gatewayIdentity.id, roles.keyVaultSecretsUser)
  scope: masterKey
  properties: {
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      roles.keyVaultSecretsUser
    )
    principalId: gatewayIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource gatewayReadsDatabaseUrl 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(databaseUrl.id, gatewayIdentity.id, roles.keyVaultSecretsUser)
  scope: databaseUrl
  properties: {
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      roles.keyVaultSecretsUser
    )
    principalId: gatewayIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource workerReadsDatabaseUrl 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(databaseUrl.id, workerIdentity.id, roles.keyVaultSecretsUser)
  scope: databaseUrl
  properties: {
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      roles.keyVaultSecretsUser
    )
    principalId: workerIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// ---------------------------------------------------------------- Blob Storage

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: take('${compact}st${suffix}', 24)
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    publicNetworkAccess: 'Enabled'
  }
}

resource blobs 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    isVersioningEnabled: true
    deleteRetentionPolicy: { enabled: true, days: 7 }
  }
}

resource files 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobs
  name: 'vcoa'
  properties: {
    publicAccess: 'None'
    immutableStorageWithVersioning: { enabled: true }
  }
}

// Every version of every file is locked for the retention period; a new version can still be
// written, which is how a draft's file is replaced (the service never deletes).
resource retention 'Microsoft.Storage/storageAccounts/blobServices/containers/immutabilityPolicies@2023-05-01' = {
  parent: files
  name: 'default'
  properties: {
    immutabilityPeriodSinceCreationInDays: retentionDays
    allowProtectedAppendWrites: false
  }
}

resource gatewayWritesFiles 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(files.id, gatewayIdentity.id, roles.storageBlobDataContributor)
  scope: files
  properties: {
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      roles.storageBlobDataContributor
    )
    principalId: gatewayIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// ---------------------------------------------------------------- PostgreSQL

resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: '${name}-pg-${take(suffix, 6)}'
  location: location
  sku: { name: 'Standard_B1ms', tier: 'Burstable' }
  properties: {
    version: '17'
    administratorLogin: postgresAdminLogin
    administratorLoginPassword: postgresAdminPassword
    storage: { storageSizeGB: 32, autoGrow: 'Enabled' }
    backup: { backupRetentionDays: 7, geoRedundantBackup: 'Disabled' }
    highAvailability: { mode: 'Disabled' }
    network: { publicNetworkAccess: 'Enabled' }
    authConfig: { passwordAuth: 'Enabled', activeDirectoryAuth: 'Disabled' }
  }
}

resource database 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: postgres
  name: 'vcoa'
  properties: { charset: 'UTF8', collation: 'en_US.utf8' }
}

// Connections from Azure services only (the two apps); TLS is required by the server.
resource azureOnly 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2024-08-01' = {
  parent: postgres
  name: 'AllowAzureServices'
  properties: { startIpAddress: '0.0.0.0', endIpAddress: '0.0.0.0' }
}

// ---------------------------------------------------------------- Container Apps

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${name}-logs'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

resource environment 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${name}-env'
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
  }
}

resource certificates 'Microsoft.App/managedEnvironments/managedCertificates@2024-03-01' = [
  for (host, i) in allHosts: if (bindDomains) {
    parent: environment
    name: certificateNames[i]
    location: location
    properties: { subjectName: host, domainControlValidation: 'CNAME' }
  }
]

resource gateway 'Microsoft.App/containerApps@2024-03-01' = if (deployApps) {
  name: '${name}-gateway'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${gatewayIdentity.id}': {} }
  }
  dependsOn: [
    gatewayPull
    gatewayReadsMasterKey
    gatewayReadsDatabaseUrl
    gatewayWritesFiles
    database
    certificates
  ]
  properties: {
    managedEnvironmentId: environment.id
    configuration: {
      ingress: {
        external: true
        targetPort: port
        transport: 'auto'
        allowInsecure: false
        customDomains: bindDomains ? customDomains : []
      }
      registries: [{ server: registry.properties.loginServer, identity: gatewayIdentity.id }]
      secrets: [
        { name: 'database-url', keyVaultUrl: databaseUrl.properties.secretUri, identity: gatewayIdentity.id }
        { name: 'secrets-master-key', keyVaultUrl: masterKey.properties.secretUri, identity: gatewayIdentity.id }
        { name: 'verifier-rpc', value: verifierRpc }
      ]
    }
    template: {
      containers: [
        {
          name: 'gateway'
          image: gatewayImage
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'PORT', value: string(port) }
            { name: 'DATABASE_URL', secretRef: 'database-url' }
            { name: 'SECRETS_MASTER_KEY', secretRef: 'secrets-master-key' }
            { name: 'STORAGE_DRIVER', value: 'azure' }
            { name: 'AZURE_STORAGE_ACCOUNT_URL', value: storage.properties.primaryEndpoints.blob }
            { name: 'AZURE_STORAGE_CONTAINER', value: files.name }
            { name: 'AZURE_CLIENT_ID', value: gatewayIdentity.properties.clientId }
            { name: 'CONSOLE_HOST', value: consoleHost }
            { name: 'VERIFIER_RPC', secretRef: 'verifier-rpc' }
            // The platform's ingress sets X-Forwarded-For; the public endpoints' rate limit uses it.
            { name: 'TRUST_PROXY', value: '1' }
          ]
          probes: [
            { type: 'Liveness', httpGet: { path: '/healthz', port: port }, periodSeconds: 30 }
            { type: 'Readiness', httpGet: { path: '/healthz', port: port }, periodSeconds: 10 }
          ]
        }
      ]
      scale: { minReplicas: gatewayMinReplicas, maxReplicas: 2 }
    }
  }
}

// The worker's settings, shared with the operator job below so a command run there sees what the
// worker sees: the same database, chains, key service and identity.
var workerEnv = [
  { name: 'DATABASE_URL', secretRef: 'database-url' }
  { name: 'CHAINS', secretRef: 'worker-chains' }
  { name: 'KEY_SERVICE', value: 'azure' }
  { name: 'AZURE_KEY_VAULT_URL', value: vault.properties.vaultUri }
  { name: 'AZURE_CLIENT_ID', value: workerIdentity.properties.clientId }
  { name: 'EVENTS_FROM_BLOCK', value: eventsFromBlock }
  { name: 'FEE_CAP_GWEI', value: feeCapGwei }
]

resource worker 'Microsoft.App/containerApps@2024-03-01' = if (deployApps) {
  name: '${name}-worker'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${workerIdentity.id}': {} }
  }
  dependsOn: [workerPull, workerReadsDatabaseUrl, workerSigns, database]
  properties: {
    managedEnvironmentId: environment.id
    configuration: {
      registries: [{ server: registry.properties.loginServer, identity: workerIdentity.id }]
      secrets: [
        { name: 'database-url', keyVaultUrl: databaseUrl.properties.secretUri, identity: workerIdentity.id }
        { name: 'worker-chains', value: workerChains }
      ]
    }
    template: {
      containers: [
        {
          name: 'worker'
          image: workerImage
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: workerEnv
        }
      ]
      // Exactly one: the worker keeps one transaction in flight per signer (spec 9.3).
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

// A job nobody starts until the operator does: one worker command (apps/worker/src/cli.ts) with the
// worker's image, identity, and settings, run while the worker is scaled to zero. `chain:force
// --send` needs this: the worker sends from the same key and a transaction sent at the same moment
// could take the deposit's nonce (runbook RB-07). It has no schedule and no ingress.
resource operatorJob 'Microsoft.App/jobs@2024-03-01' = if (deployApps) {
  name: '${name}-operator'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${workerIdentity.id}': {} }
  }
  dependsOn: [workerPull, workerReadsDatabaseUrl, workerSigns, database]
  properties: {
    environmentId: environment.id
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: 900
      replicaRetryLimit: 0
      manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 }
      registries: [{ server: registry.properties.loginServer, identity: workerIdentity.id }]
      secrets: [
        { name: 'database-url', keyVaultUrl: databaseUrl.properties.secretUri, identity: workerIdentity.id }
        { name: 'worker-chains', value: workerChains }
      ]
    }
    template: {
      containers: [
        {
          name: 'operator'
          image: workerImage
          // Does nothing until a start names the command (az containerapp job start --args).
          command: ['node']
          args: ['--version']
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: workerEnv
        }
      ]
    }
  }
}

// ---------------------------------------------------------------- alerts reach the operator

// The worker writes each new alert once to its log as JSON ({"msg":"alert","severity":...}); these
// rules read that log and email the operator (spec 9.3, 11; plan P8.7).
var alertQuery = 'ContainerAppConsoleLogs_CL | where ContainerAppName_s == "${name}-worker" | where Log_s has \'"msg":"alert"\''

resource operator 'Microsoft.Insights/actionGroups@2023-01-01' = if (!empty(operatorEmail)) {
  name: '${name}-operator'
  location: 'global'
  properties: {
    groupShortName: take(compact, 12)
    enabled: true
    emailReceivers: [{ name: 'operator', emailAddress: operatorEmail, useCommonAlertSchema: true }]
  }
}

resource criticalAlerts 'Microsoft.Insights/scheduledQueryRules@2023-12-01' = if (!empty(operatorEmail)) {
  name: '${name}-critical-alerts'
  location: location
  properties: {
    displayName: 'Critical alerts from the anchor worker'
    description: 'A critical alert: an overdue seal, endpoints that disagree, a failed operation, a change the service did not make.'
    severity: 1
    enabled: true
    evaluationFrequency: 'PT5M'
    windowSize: 'PT5M'
    scopes: [logs.id]
    // The table appears with the worker's first log line, after this rule exists.
    skipQueryValidation: true
    criteria: {
      allOf: [
        {
          query: '${alertQuery} and Log_s has \'"severity":"critical"\''
          timeAggregation: 'Count'
          operator: 'GreaterThan'
          threshold: 0
          failingPeriods: { numberOfEvaluationPeriods: 1, minFailingPeriodsToAlert: 1 }
        }
      ]
    }
    autoMitigate: false
    actions: { actionGroups: [operator.id] }
  }
}

resource warningAlerts 'Microsoft.Insights/scheduledQueryRules@2023-12-01' = if (!empty(operatorEmail)) {
  name: '${name}-warning-alerts'
  location: location
  properties: {
    displayName: 'Warnings from the anchor worker'
    description: 'A stalled queue, slow confirmation, a low balance, an endpoint behind or unreachable.'
    severity: 2
    enabled: true
    evaluationFrequency: 'PT15M'
    windowSize: 'PT15M'
    scopes: [logs.id]
    skipQueryValidation: true
    criteria: {
      allOf: [
        {
          query: '${alertQuery} and Log_s has \'"severity":"warning"\''
          timeAggregation: 'Count'
          operator: 'GreaterThan'
          threshold: 0
          failingPeriods: { numberOfEvaluationPeriods: 1, minFailingPeriodsToAlert: 1 }
        }
      ]
    }
    autoMitigate: false
    actions: { actionGroups: [operator.id] }
  }
}

// ---------------------------------------------------------------- outputs (nothing secret)

output registryName string = registry.name
output registryLoginServer string = registry.properties.loginServer
output keyVaultUri string = vault.properties.vaultUri
output storageBlobEndpoint string = storage.properties.primaryEndpoints.blob
output postgresHost string = postgres.properties.fullyQualifiedDomainName
@description('Each host needs a TXT record asuid.<host> with this value, and a CNAME to gatewayFqdn')
output customDomainVerificationId string = environment.properties.customDomainConfiguration.customDomainVerificationId
output gatewayFqdn string = deployApps ? gateway!.properties.configuration.ingress.fqdn : ''
