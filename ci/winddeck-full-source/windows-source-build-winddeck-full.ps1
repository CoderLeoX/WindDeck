#requires -Version 5.1
param([Parameter(Mandatory=$true)][ValidateSet('Package')][string]$Mode)
$ErrorActionPreference = 'Stop'
$initial = Get-Location
$work = Join-Path $env:GITHUB_WORKSPACE 'source'
$ci = Join-Path $env:GITHUB_WORKSPACE 'checkpoint'
$logs = Join-Path $env:RUNNER_TEMP 'windterm-build-evidence'
New-Item -ItemType Directory -Path $logs | Out-Null
function Tool([string]$Name, [string]$Program, [string[]]$Arguments) {
    Write-Host "START $Name"
    # Native tools often write ordinary progress to stderr on Windows.
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $global:LASTEXITCODE = -1
    try {
        & $Program @Arguments 2>&1 | ForEach-Object { $_.ToString() } | Tee-Object -FilePath "$logs\$Name.log"
        $exit = $global:LASTEXITCODE
    } finally { $ErrorActionPreference = $prev }
    if ($exit -ne 0) { throw "$Name exit $exit" }
    Write-Host "PASS $Name"
}
function Assert-Tap([string]$Name,[int]$Count) {
    $tap=Get-Content -LiteralPath "$logs\$Name.log" -Raw
    foreach($line in @("# tests $Count","# pass $Count",'# fail 0','# skipped 0')) {
        if($tap -notmatch ('(?m)^'+[regex]::Escape($line)+'\r?$')) { throw "$Name missing required TAP summary: $line" }
    }
    Write-Host "PASS $Name exact TAP $Count/$Count, zero fail/skip"
}
function Pin([string]$File,[string]$Hash) {
    if ((Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash -ne $Hash) { throw "SHA256 mismatch: $File" }
}
try {
    Set-Location $ci
    if(git.exe status --porcelain){throw 'Independent CI checkout is not clean'}
    $ciHead=(git.exe rev-parse HEAD).Trim()
    $ciWorkflows=@(git.exe ls-tree -r HEAD --name-only -- .github/workflows)
    if($LASTEXITCODE -ne 0 -or $ciWorkflows.Count -ne 1 -or $ciWorkflows[0] -cne '.github/workflows/winddeck-windows-stage14.yml'){throw 'Unexpected workflow inherited into independent build branch'}
    Set-Location $work
    $sourceCommit=(git.exe rev-parse HEAD).Trim()
    if($LASTEXITCODE -ne 0 -or $sourceCommit -ne 'd0fa686515385de7f4d83f4fa1a0c7846b387d11'){throw 'Wrong exact independent repository source commit'}
    if(git.exe status --porcelain){throw 'Independent source checkout is not clean'}
    $tree=(git.exe write-tree).Trim()
    if($LASTEXITCODE -ne 0 -or $tree -ne 'd8d03236dbfb6d95bef952c7146bdcf4a643ce89'){throw 'Wrong exact independent repository source tree'}
    $sourceWorkflows=@(git.exe ls-tree -r HEAD --name-only -- .github/workflows)
    if($LASTEXITCODE -ne 0 -or $sourceWorkflows.Count){throw 'Independent initial source must not contain CI workflows'}
    $manifest=Join-Path $ci 'ci/winddeck-full-source/winddeck-source-lock.txt'
    Pin $manifest 'cc2e63918c1dcc39f438e75742cc41576654fa5c175c0721c952f3d26174b506'
    $docOnly='^(?:README(?:\.(?:de-DE|es-ES|id-ID|it-IT|ja-JP|ko-KR|pl-PL|pt-BR|ru-RU|zh-CN))?\.md|(?:CHANGELOG|CONTRIBUTING|GITHUB-METADATA|NOTICE|SECURITY|THIRD-PARTY-NOTICES)\.md|SHA256SUMS|tabby-web-demo/data/README\.winddeck\.md|extras/automator-workflows/README\.winddeck\.md|docs/(?:BUILDING\.md|RELEASE-CHECKLIST\.md|SOURCE-PROVENANCE\.md|upstream-ci/(?:build|codeql-analysis|docs|release)\.reference\.yml|kofi\.png|readme(?:-ssh|-terminal)?\.png)|\.github/(?:FUNDING\.yml|dependabot\.yml|stale\.yml|pull_request_template\.md|ISSUE_TEMPLATE/(?:config\.yml|bug_report\.yml|feature_request\.yml|feature_request\.md|issue-report\.md)|workflows/(?:build|codeql-analysis|docs|release)\.yml))$'
    $entries=@(git.exe ls-tree -r HEAD)
    if($LASTEXITCODE -ne 0){throw 'Cannot read source Git tree'}
    $projected=@($entries | Where-Object {($_ -split "`t",2)[1] -cnotmatch $docOnly})
    $expected=@(Get-Content -LiteralPath $manifest)
    if(($projected -join "`n") -cne ($expected -join "`n")){throw 'Functional source manifest mismatch; only listed document/metadata files may differ'}
    if((Test-Path -LiteralPath (Join-Path $work 'tabby-web-demo/data/linux.iso')) -or (Test-Path -LiteralPath (Join-Path $work 'tabby-web-demo/data/v86state.bin'))){throw 'Unexpected optional web demo image in exact Windows source snapshot'}
    foreach($omitted in 'tabby-web-demo/data/v86.wasm','extras/automator-workflows/Open Tabby here.workflow/Contents/_CodeSignature','extras/automator-workflows/Paste path into Tabby.workflow/Contents/_CodeSignature'){
        if(Test-Path -LiteralPath (Join-Path $work $omitted)){throw 'Unexpected omitted legacy demo/signature data in independent Windows snapshot'}
    }
    Pin (Join-Path $work 'extras/automator-workflows/README.winddeck.md') 'cabff0abaa5801ad06b58ba805907867c9fe45e049b8a1b26664f1de1b9453fb'
    Pin (Join-Path $work 'tabby-web-demo/data/README.winddeck.md') '6761b74854d99328e017729fcec543fe97317152386790a541a8a84cc8829b65'
    Write-Host "FUNCTIONAL SOURCE PASS: $($projected.Count) tracked mode/blob/path entries, exact reviewed projection"
    # Standalone snapshot has no inherited upstream tags. Keep the official
    # vars.mjs git-describe mechanism using a local-only version tag. This is
    # not pushed, signed or treated as a release; the artifact remains RC31.
    $tag='v0.1.0-rc.35'
    $existingTags=@(git.exe tag --list)
    if($LASTEXITCODE -ne 0 -or $existingTags.Count){throw 'Unexpected pre-existing version tags in exact source checkout'}
    Tool local-ci-version git.exe @('tag',$tag,$sourceCommit)
    $describe=(git.exe describe --tags).Trim()
    if($LASTEXITCODE -ne 0 -or $describe -cne $tag){throw 'Wrong local RC35 build version tag'}
    $base='4f0654da4b95ed5b68a34abd09e15d268535c82d'
    $checkpoint=$sourceCommit
    Pin (Join-Path $work 'tabby-serial/tests/serialIntegratedStress.test.cjs') '41a293b8a1361f749eabafc3d4e6aa477a4d0cb7ec7d8a6d8f5ed6cf175a27bf'
    Pin (Join-Path $work 'tabby-serial/tests/serialConfigStress.test.cjs') 'a85542299dc2aae31cffd68941361784515ede6b408640e7d8cf5a048d4ecd8c'
    Pin (Join-Path $work 'tabby-core/test/experimentalPrivacy.test.mjs') 'e107c19a609e99032dc3ea32e616552541ad730dd2fc4a17adeb31faf37be548'
    Pin (Join-Path $work 'tabby-serial/test/serialLogSettings.template.test.mjs') 'a5fcc74cf2a1166b951262f5398939a4696bb838ab4d94206328ac6859c27491'
    Pin (Join-Path $work 'build/test/independentIdentity.test.cjs') '4460a3e3602e27ac63295aaa470aecb9ff2c9bc78d911bf5f92a2372d4f8549b'
    Pin (Join-Path $work 'tabby-core/test/hotkeysFormFocus.test.mjs') '578ad1a29396f0e3bd80c8089711b73ebcbb0f718ed9a6e7a3ad25534d7ab19d'
    Pin (Join-Path $work 'tabby-core/test/workspaceSidebarDock.test.mjs') 'c210dcfea35737e35b64717a7f0d6634730c310cc23292ed2d36278936e27ef3'
    Pin (Join-Path $work 'tabby-core/test/openSessionFinder.test.mjs') '1610810fa922b162d06c04ccdee0268e80b6c04c7612d4499f3cd04f30bfc443'
    Pin (Join-Path $work 'tabby-serial/test/currentLogOpener.test.ts') 'ee574b8ca38f6fe1b4da584c1b8bee593884121c3aa61da2a21274c9f5b00bec'
    Pin (Join-Path $work 'tabby-serial/test/currentLogOpener.template.test.mjs') '780f2f7d52c1c951a3d56cc182cc891565453b48814350c4dc2d6f92f82f43bc'
    Pin (Join-Path $work 'tabby-ssh/test/shellLogging.template.test.ts') '5ef499c9e60e88affe7bba73c8bf40344cca65f073892d7fdbb6afdcab39660f'
    Pin (Join-Path $work 'tabby-terminal/test/searchControlFocus.browser.mjs') 'fa6e6d848236d05859440d85fe2734df82bb9110da3d2e39ae2a9217db13f711'
    Pin (Join-Path $work 'tabby-terminal/src/api/baseTerminalTab.component.ts') '7b8751b8e74ac05baf15a37996bbf76e3f82076f4d23d3439e198c5a23efd98e'
    Pin (Join-Path $work 'tabby-terminal/src/components/baseTerminalTab.component.pug') '23aebf0e75180faf3627998dc949813eee1eee31f96a0c0e50b2709cf9317931'
    Pin (Join-Path $work 'tabby-terminal/test/pasteLifecycleAngular.browser.mjs') '4a6ea2fcb51fd631e15d27ddc1dfbedc48a737875b1632ca78fc79d5803c4cec'
    Pin (Join-Path $work 'tabby-terminal/test/searchEscapeAnimation.browser.mjs') 'dc0b2f1e29935e040ef3d615ad716da2da5bd9daeb877cea7575540eb8552ad3'
    Pin (Join-Path $work 'tabby-terminal/test/sidebarWindowFocus.browser.mjs') 'd982ddc68c4204ee206d7cd8c430868aa3fbde834fdbe4dfe246ea711a0d3923'
    Pin (Join-Path $work 'tabby-settings/test/multiHotkeyPointer.browser.mjs') '37d8bafc31b4c4557eec9887aed5996a60ff13f9fa0c702f44b655829eaa4946137'
    Pin (Join-Path $work 'tabby-core/test/liveSessionRename.browser.mjs') 'e5c37290012d6bf9ab7a0ee55db1bd4ceaf490f685199dfad095893f964066b2'
    Pin (Join-Path $work 'tabby-terminal/test/pinnedMarkManager.browser.mjs') '763c75689e89f5642bc3670930c32affd9d70d2804785d1eef147ab7dfdadaaf'
    Pin (Join-Path $work 'tabby-terminal/test/quickBar.browser.mjs') 'c69764e755b94448b833106aaf7477583d6c4a71abffb900d7218c0e4e8084b6'
    Pin (Join-Path $work 'tabby-core/test/tabOrderMenu.browser.mjs') '168742b1c613636d8f820cd2a538745af0460a4b2fedf6fb02b7827a7b09c1d7'
    Pin (Join-Path $work 'tabby-core/test/tabOrderMenu.test.mjs') 'f800b95da9cf42e29ee497669a9288cd72e27310cb6be3a95767dc4f1f8250ec'
    Pin (Join-Path $work 'tabby-serial/tests/ymodemUpload.test.mjs') '38ba867fdfbe2ac71eb24e30f85803fba3f9fbfd38f157f995b3b95645f8a7aa'
    Pin (Join-Path $work 'tabby-serial/src/ymodemUpload.ts') '6a2b2873cf9be104ae35705707e00488f216be6c09c805adcab5e0054fb7d3ad'
    Pin (Join-Path $work 'tabby-serial/tests/ymodemReceive.test.mjs') '075b3828581f3d74908474b6fa6a67978e03967bd18f0e9b799f1b5bb41c038f'
    Pin (Join-Path $work 'tabby-serial/test/ymodemReceive.browser.mjs') '68ee205afe7ea805dba8f8c493c76e7a16e9ad51d00ab087286962a62c6a8033'
    Pin (Join-Path $work 'tabby-serial/test/serialWorkbenchLayout.browser.mjs') 'b2f2aa3aab5f4c7ab0f6bb7920e7ec46816edc4bd5ded3839dc18728909b3174'
    Pin (Join-Path $work 'tabby-serial/src/ymodemReceive.ts') 'edfb68bc63664a6049667f137eb44bcb8e6a8ae3b0145d76eb21794b05059c15'
    Pin (Join-Path $work 'tabby-serial/tests/native/ymodemLrzszSenderPeer.py') '888dfc2e89821189ba729fe919c15151c91eabacbac6908e7aaadc2b7162f1ff'
    Pin (Join-Path $work 'tabby-serial/tests/native/atomicReceiveSave.test.cjs') '25e23f2d0d49d33715702c557ae65cecdd352e3ecc3903b31bf009d2201df094'
    Pin (Join-Path $work 'tabby-serial/tests/native/xmodemReceiver.test.cjs') '719a93af6d61cf7e62d9b78c408274c8a7ac3bd16f9ce96e7278f0bdfbbca18f'
    Pin (Join-Path $work 'tabby-serial/src/xmodemReceiver.ts') 'c67b7ae32caa692f297006d8aeb50ba21bc7544103a21e2d2ceaa7db50f5ac93'
    Pin (Join-Path $work 'tabby-core/test/saveLayoutFolder.test.mjs') '5f0a56cb4515ff1de84403f895768c9fcb857f427067b0af654e42e41f6be84a'
    Pin (Join-Path $work 'tabby-core/test/workspaceSessionNavigator.test.mjs') '6a731dc1b8a2069771c65a75b5dc170ec7cc1e1ff75666587fe92705be430f97'
    Pin (Join-Path $work 'tabby-core/test/workspaceSessionNavigator.browser.mjs') '6d64d6ffa06f01ec9fa012ea2953d483cc3b0650bca71fde91daf07908dbc9ab'
    Pin (Join-Path $work 'tabby-terminal/test/quickBarModify.browser.mjs') 'f1634e57111fa9c74dfb7bced4564ab1aef23199b332f03edf6e15519a2d755b'
    Pin (Join-Path $work 'tabby-serial/test/logTailPreview.browser.mjs') '9d7a43d1cf33c2b0da842b81a400f8225ca449ef61eb40e593cb94096b98fc69'
    Pin (Join-Path $work 'tabby-serial/test/logTailPreview.test.ts') '464a1fbdfa8cc633f97f4bd6150dc66411f0149fbd7d8ce0e2b0635dcc33796c'
    Pin (Join-Path $work 'tabby-core/test/tabDragOrder.browser.mjs') 'f2cecaa7bc7065ba963152a2ed2c0ff4913ca0e6d26de90c1f1842d9c3caca98'
    Pin (Join-Path $work 'tabby-terminal/test/rxRecordTimeline.test.mjs') 'a59a0232621a919442df93615de0f1e7cede37b0ab4cf076d7fbc863f10f7a6f'
    Pin (Join-Path $work 'tabby-terminal/test/rxRecordProvenance.test.ts') '41763f20cabe79315b03b9ca8b9579fd64db5e027418ecd2d2736046e0d5e107'
    Pin (Join-Path $work 'tabby-terminal/test/rxRecordMemory.challenge.mjs') 'a0b8ae7023fd4255ff53ea3772b5cd7262902b758701157b8998e3ca8a2cf983'
    Pin (Join-Path $work 'tabby-core/test/saveLayoutFolder.browser.mjs') 'b56c69a6913009d86b5436c4de4a54c5636105eb2cecfa953cda45a4744b383e'
    Pin (Join-Path $work 'tabby-terminal/test/rxRecordView.browser.mjs') 'dc0d2c117162af80c57c07216e7f2a04e59612475e2f9e41c9fd83287c92a2c9'
    Pin (Join-Path $work 'tabby-terminal/test/quickBarPickerHotkey.browser.mjs') '5957b9791cec6320f7e47f9c306343aacb86335b485c3a5afa675dda9e111299'
    Pin (Join-Path $work 'tabby-terminal/test/quickBarPickerNativeModal.browser.mjs') 'e7669d789984c218221dcf1a16ab9b215a471711f787dc681deba010ae1f328e'
    Pin (Join-Path $work 'tabby-terminal/test/intelligentCtrlC.browser.mjs') 'b4f262fe2dab82a5f1851dbf8be59d8bfd5ec038d1be2106d7d212be551c8a1d'
    Pin (Join-Path $work 'tabby-core/test/selectorStartupDependency.test.mjs') 'fbfab8466e3dc91eef8c1e634222d010ab8d49143d2edf37f8b8cda2146acb61'
    Pin (Join-Path $work 'tabby-core/src/services/selector.service.ts') 'e332a5366a851ff633a528eedb6069613939b6d061652e52032ae31c5824adc7'
    Pin (Join-Path $work 'tabby-core/test/windTermSessionImport.test.mjs') '3cf01e694a9f5611529f747b240aa17e5774b4e3b104300dd19f0d62f6ca9606'
    Pin (Join-Path $work 'tabby-core/test/windTermSessionImport.browser.mjs') 'b0be75bf934666a8cee98ff48217b9870491b3cc919566c99456b893090a3979'
    Pin (Join-Path $work 'tabby-core/src/components/windTermSessionImport.ts') 'b702ebdae8b2ac040d3f0af36e9c7a4d890177491c37406c475f02c118bfecba'
    Pin (Join-Path $work 'tabby-settings/src/components/windTermImportModal.component.ts') '367cd12a6c2c24733687353b89ebfe91e8dade6b0c99e2242952815b2211473e'
    Pin (Join-Path $work 'tabby-terminal/src/recording/logTailPreview.ts') '39802898d2153e002dc40f62d11c6c3a92b4d13a5477cb8195a6deaa39070c35'
    Pin (Join-Path $work 'tabby-terminal/src/quickCommands.ts') '11812b25680c33ad880fd76cbb306a926ef7bc212db3b1c876c7c9ac966af39f'
    Pin (Join-Path $work 'tabby-core/src/services/hotkeys.service.ts') 'b795643176c3fec20bbc5a07eeb4452225d1c657f9ad54ef4e7ef77e8c6d0a17'
    Pin (Join-Path $work 'tabby-terminal/src/frontends/xtermFrontend.ts') 'e7df2136b5fa74101884fc01688a5b91c70aa665b0cf098557a4a39e2e6764ea'
    Pin (Join-Path $work 'tabby-settings/src/components/profilesSettingsTab.component.ts') '7fe405649765af93789185d6416620ade264f719928a36449df8b6ec3260ba1a'
    Pin (Join-Path $work 'tabby-terminal/test/quickBar.test.cjs') '1d42bae9c6139ff04b4dc12e95954d30548055a976e0b646b9f59f967ad98c47'
    Pin (Join-Path $work 'tabby-serial/tests/zmodemUpload.test.mjs') 'f86a9e3b2fbadc88391a435542385f000a27656d82779567211904cac2ea7296'
    Pin (Join-Path $work 'tabby-serial/test/zmodemUpload.browser.mjs') '6c995f190a0b63d91993212a78d99ce54302a1f96bd91ab2c81563b80e14d371'
    Pin (Join-Path $work 'tabby-serial/src/zmodemUpload.ts') '75ccc6fe208a1049db14d39a8ccc684c8d180d473f7b49f1f342ed83b6554df4'
    Pin (Join-Path $work 'tabby-core/src/components/appRoot.component.ts') 'e193e559f40987c879177225b5b579dc85809a33aa0ccea7bc015e924ca12103'
    Pin (Join-Path $work 'tabby-core/test/workspaceAddressEntry.browser.mjs') '1bca86f9fd443704e3825a467b142388406b971ec8b7280009b525a23517a409'
    Pin (Join-Path $work 'tabby-core/test/workspaceAddressPrefill.test.mjs') '56a209e5c46e827b39b7d52bacfdac6ff85bdbd70dacb20f52e39a5e4bbf65d7'
    Pin (Join-Path $work 'tabby-terminal/src/components/logTailPreview.component.ts') '7205b087752b0a60d5fb0f5e15c4b2d80ff3a4115016dcbed634b796a4089fb7'
    Pin (Join-Path $work 'tabby-terminal/src/components/logTailPreview.component.pug') '3d1e55fe011a85bac3dc2471d6c4ade54c06fd6030a7c9580cb252f3fce35366'
    Pin (Join-Path $work 'tabby-serial/src/components/serialLogSettings.component.pug') '6d9e4072416bd41b378a77b215ca9138ff92c09b92287d53e8e79308f9e3490c'
    Pin (Join-Path $work 'tabby-core/src/components/appRoot.component.pug') '6e6548188d80c1a5cb65fab2120c63fe3164038de688d437c555faaf3b4fcb37'
    Pin (Join-Path $work 'tabby-core/test/workspaceSpatialPane.test.mjs') '4e5e494cda996db8465c3b915e57378fe165f817b1ba0a8049cf1c46e0d24a5c'
    Pin (Join-Path $work 'tabby-core/test/workspaceSpatialPane.browser.mjs') '50f403b1c34e6ba169240a5cbfae6f4dfeafa58bbb0e7f72263e8655eb5d9b68'
    Pin (Join-Path $work 'tabby-terminal/src/components/searchPanel.component.pug') 'e227223fa0c1fe582f9a5a3e1552578b6f2ee570b2b59abe8830a0cf7547ace6'
    Pin (Join-Path $work 'tabby-terminal/src/components/searchPanel.component.scss') 'c99e673f7090ca4250452b6791247b72f5c330d2ecdc8376b40baeda7924b8bc'
    Pin (Join-Path $work 'tabby-terminal/src/components/searchPanel.component.ts') '3070de6dc5553c08b98b94c1ea1e99a7755d293b8d6cfa85c85586135a3836da'
    Pin (Join-Path $work 'tabby-terminal/test/sessionSearchEntry.test.mjs') '471435ec2c26c61a97238eaab0b43331bfb662df32e38027c15f7b199f221a0e'
    Pin (Join-Path $work 'tabby-serial/src/components/serialTab.component.pug') 'f4abc63cb3698a8e872bd06e0eaf33003a6624d7b9c7a55f450831f4da21b9c6'
    Pin (Join-Path $work 'tabby-serial/test/serialRecordingPanelOverflow.browser.mjs') '59781678a2558c42440aa7b3897e303785f645912ec07b8ea516defde6031323'
    Tool source-diff-check git.exe @('diff','--cached','--check')
    "MODE=$Mode TREE=$tree DESCRIBE=$tag UPSTREAM=$base SOURCE_COMMIT=$sourceCommit CI_COMMIT=$ciHead FUNCTIONAL_SOURCE_PROJECTION=cc2e63918c1dcc39f438e75742cc41576654fa5c175c0721c952f3d26174b506" | Set-Content -LiteralPath "$logs\source.txt" -Encoding UTF8
    # Official Tabby vars.mjs transforms any hyphen into '-c' for its nightly
    # git-describe convention. Our actual version tag is a legitimate explicit
    # semver RC. Preserve its exact value in this runner only (no product source
    # change or remote tag), retain official build scripts and record the diff.
    $versionScript='scripts/vars.mjs'
    $versionBefore=Get-Content -LiteralPath $versionScript -Raw
    $oldVersion=@'
version = version.replace('-', '-c')

if (version.includes('-c')) {
    version = semver.inc(version, 'prepatch').replace('-0', `-nightly.${process.env.REV ?? 0}`)
}
'@
    $newVersion=@'
if (version !== '0.1.0-rc.35' || !semver.valid(version)) {
    throw new Error('Unexpected independent WindDeck RC35 build version: ' + version)
}
'@
    $oldVersion=$oldVersion.Replace("`r`n","`n")
    $newVersion=$newVersion.Replace("`r`n","`n")
    if([regex]::Matches($versionBefore,[regex]::Escape($oldVersion)).Count -ne 1){throw 'Official version calculation drift'}
    [IO.File]::WriteAllText((Join-Path $work $versionScript),$versionBefore.Replace($oldVersion,$newVersion),[Text.UTF8Encoding]::new($false))
    (git.exe diff -- $versionScript) | Set-Content -LiteralPath "$logs\build-only-rc-version.diff" -Encoding UTF8
    # Only build-process adaptation to ensure nested Yarn installs are frozen.
    # Product code and all dependency locks are left unchanged.
    $nested='scripts/install-deps.mjs'
    $before=Get-Content -LiteralPath $nested -Raw
    $needle='yarn install --force --network-timeout 1000000'
    if ([regex]::Matches($before,[regex]::Escape($needle)).Count -ne 3) { throw 'Nested install script drift' }
    [IO.File]::WriteAllText((Join-Path $work $nested),$before.Replace($needle,'yarn install --force --frozen-lockfile --network-timeout 1000000'),[Text.UTF8Encoding]::new($false))
    (git.exe diff -- $nested) | Set-Content -LiteralPath "$logs\build-only-frozen-install.diff" -Encoding UTF8
    $env:RUST_TARGET_TRIPLE='x86_64-pc-windows-msvc'
    $env:ARCH='x64'
    $env:REV='5'
    $env:npm_config_msvs_version='2022'
    $env:CSC_IDENTITY_AUTO_DISCOVERY='false'
    foreach($name in 'SM_KEYPAIR_ALIAS','SM_CODE_SIGNING_CERT_SHA1_HASH','KEYGEN_TOKEN','CSC_LINK','WIN_CSC_LINK','CSC_NAME','WIN_CSC_NAME','GH_TOKEN','GITHUB_TOKEN','SENTRY_AUTH_TOKEN'){
      [Environment]::SetEnvironmentVariable($name,$null,'Process')
    }
    Tool node-version node.exe @('--version')
    Tool rust-version rustc.exe @('-vV')
    $tools=Join-Path $env:RUNNER_TEMP 'windterm-ci-tools'
    Tool tools npm.cmd @('install','--prefix',$tools,'--no-audit','--no-fund','yarn@1.22.22','node-gyp@10.2.0','playwright-core@1.66.1','esbuild@0.28.2','bootstrap@5.3.8','fuzzy-search@3.3.0','@xterm/xterm@6.0.0','@xterm/addon-search@0.16.0','@xterm/addon-webgl@0.19.0','uuid@9.0.1')
    $env:Path="$tools\node_modules\.bin;$env:Path"
    $env:npm_config_node_gyp="$tools\node_modules\node-gyp\bin\node-gyp.js"
    $yarn="$tools\node_modules\.bin\yarn.cmd"
    Tool yarn-version $yarn @('--version')
    Tool dependencies $yarn @('--frozen-lockfile','--network-timeout','1000000')
    $versionProbe=Join-Path $work '.winddeck-ci-version.mjs'
    @'
import {version} from './scripts/vars.mjs'
if (version !== '0.1.0-rc.35') throw Error('Wrong RC35 package version: '+version)
console.log('WINDDECK_PACKAGE_VERSION='+version)
'@ | Set-Content -LiteralPath $versionProbe -Encoding ASCII
    try { Tool exact-package-version node.exe @($versionProbe) }
    finally { Remove-Item -LiteralPath $versionProbe -Force }

    # Electron 43 defers downloading the executable; stage1 exposed that
    # npm/yarn success alone is not evidence of a usable Electron binary.
    $electronInstaller=Join-Path $work 'node_modules\.bin\install-electron.cmd'
    if (!(Test-Path -LiteralPath $electronInstaller -PathType Leaf)) { throw 'Electron package installer missing' }
    Tool electron-install $electronInstaller @()
    # Verify the upstream C++ patch is present in the installed source and
    # explicitly rebuild it from source (stock N-API prebuild is insufficient).
    # The locked 11.0.3 npm tar already ships the Unicode change. Its
    # serialport_win.h differs from the patch's exact target by one known
    # trailing space only, causing git apply --reverse --check to reject.
    # Check entire canonical Git blobs, not a fuzzy hunk or a few symbols.
    $verifyPatch=Join-Path $work '.mark42-serial-source-check.cjs'
    @'
const fs=require('node:fs'), crypto=require('node:crypto'), path=require('node:path');
const target=path.resolve('app/node_modules/@serialport/bindings-cpp/src');
const blob=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const expected={
  'serialport_win.cpp':'910023ea3c8692fb9cefda92aad5ca9d163b02b2',
  'serialport_win.h':'739b5ddeba2dd02d456a9739748be8d41fe5a813'
};
for(const [file,want] of Object.entries(expected)){
  let b=Buffer.from(fs.readFileSync(path.join(target,file),'utf8').replace(/\r\n/g,'\n'),'utf8');
  const actual=blob(b);
  if(file==='serialport_win.h'&&actual==='b5357373830f3705a892907c0e18e7e87bbb266a'){
    const source=b.toString('utf8'), from='ListBaton"), \n';
    if(source.split(from).length!==2)throw Error('Unexpected locked header whitespace');
    b=Buffer.from(source.replace(from,'ListBaton"),\n'),'utf8');
  }
  const canonical=blob(b);
  if(canonical!==want)throw Error(file+' actual='+actual+' canonical='+canonical+' expected='+want);
  console.log(file+' exact canonical Git blob '+canonical+' (installed '+actual+')');
}
console.log('Locked upstream serial Unicode patch source PASS');
'@ | Set-Content -LiteralPath $verifyPatch -Encoding ASCII
    try { Tool serial-patch-check node.exe @($verifyPatch) }
    finally { Remove-Item -LiteralPath $verifyPatch -Force }
    $rebuildProbe=Join-Path $work '.mark42-rebuild.mjs'
    $abiProbe=Join-Path $work '.mark42-electron-check.cjs'
    $launchProbe=Join-Path $work '.mark42-electron-launch.cjs'
    @'
import path from 'node:path'
import { rebuild } from '@electron/rebuild'
let found=false,done=false
const task=rebuild({buildPath:path.resolve('app'),electronVersion:'43.7.0',arch:'x64',force:true,onlyModules:['@serialport/bindings-cpp'],buildFromSource:true})
task.lifecycle.on('module-found',name=>{ console.log('module-found',name); if(name==='@serialport/bindings-cpp')found=true })
task.lifecycle.on('module-done',name=>{ console.log('module-done',name); if(name==='@serialport/bindings-cpp')done=true })
await task
if(!found||!done)throw Error('Patched serial binding was not rebuilt')
'@ | Set-Content -LiteralPath $rebuildProbe -Encoding ASCII
    @'
const assert=require('node:assert/strict');
const {createRequire}=require('node:module');
const path=require('node:path');
const req=createRequire(path.resolve('app/package.json'));
const {SerialPort}=req('serialport');
const russh=req('russh');
(async()=>{
  assert.equal(process.arch,'x64');
  assert.equal(process.versions.electron,'43.7.0');
  assert.equal(typeof russh.SSHClient.connect,'function');
  assert.ok(Array.isArray(await SerialPort.list()));
  const natives=Object.keys(require.cache).filter(p=>p.endsWith('.node'));
  assert.ok(natives.some(p=>p.endsWith('russh.win32-x64-msvc.node')));
  assert.ok(natives.some(p=>p.includes('bindings-cpp')&&/build[\\/]Release/i.test(p)), 'rebuilt serial source binding not loaded');
  console.log('Electron patched serial and russh runtime PASS');
})().catch(e=>{console.error(e);process.exitCode=1});
'@ | Set-Content -LiteralPath $abiProbe -Encoding ASCII
    @'
const {spawnSync}=require('node:child_process');
const env={...process.env,ELECTRON_RUN_AS_NODE:'1'};
delete env.RUST_TARGET_TRIPLE;
const p=spawnSync(require('electron'),['.mark42-electron-check.cjs'],{env,encoding:'utf8',windowsHide:true,timeout:30000});
process.stdout.write(p.stdout||'');
process.stderr.write(p.stderr||'');
if(p.error)throw p.error;
if(p.status!==0||!(p.stdout||'').split(/\r?\n/).includes('Electron patched serial and russh runtime PASS'))throw Error('Electron runtime gate exit='+p.status);
'@ | Set-Content -LiteralPath $launchProbe -Encoding ASCII
    try {
      Tool serial-rebuild node.exe @($rebuildProbe)
      Tool electron-runtime node.exe @($launchProbe)
    } finally { Remove-Item -LiteralPath $rebuildProbe,$abiProbe,$launchProbe -Force }
    $lockChanges=@(git.exe diff --name-only | Where-Object {$_ -match '(?:^|/)yarn\.lock$'})
    if ($lockChanges.Count) { throw 'Dependency installation unexpectedly changed tracked lockfiles' }
    $env:NODE_PATH="$work\app\node_modules"
    Tool typings-preflight $yarn @('run','build:typings')
    Tool payload-test node.exe @('--experimental-strip-types','--test','--test-reporter=tap','tabby-serial/test/serialPayload.test.ts')
    Assert-Tap payload-test 11
    Tool ssh-unit $yarn @('run','test:ssh-term')
    Assert-Tap ssh-unit 92
    if($Mode -ne 'Baseline'){
      # Enable XMODEM interop with the same pinned independent Python peer.
      # Only executable spelling is normalized for actual Windows runner.
      $peer=Join-Path $env:RUNNER_TEMP 'winddeck-xmodem-peer'
      Tool python-peer-dep python.exe @('-m','pip','install','--disable-pip-version-check','--target',$peer,'xmodem==0.4.7')
      $env:XMODEM_PEER_PATH=$peer
      # Exact CI-only Windows anonymous binary pipe fixture overlay. Product
      # source/tree stays frozen; preserve the complete test fixture diff.
      $pythonPeerSource='tabby-serial/tests/pythonXmodemPeer.py'
      Pin (Join-Path $work $pythonPeerSource) '7000f5d8b292f72b1810fe5b8d0a6ec546ee524e6ef3394fb17976d8dcc03170'
      $pythonPeerOverlay=Join-Path $ci 'ci/winddeck-full-source/pythonXmodemPeer.py'
      Pin $pythonPeerOverlay 'f3fc662c0ac6f9c321088f7eb96c83555628d5f271a1501d92c5b0231f0ab8d3'
      Copy-Item -LiteralPath $pythonPeerOverlay -Destination (Join-Path $work $pythonPeerSource) -Force
      Pin (Join-Path $work $pythonPeerSource) 'f3fc662c0ac6f9c321088f7eb96c83555628d5f271a1501d92c5b0231f0ab8d3'
      (git.exe diff -- $pythonPeerSource) | Set-Content -LiteralPath "$logs\build-only-xmodem-win-pipe.diff" -Encoding UTF8
      $peerTest='tabby-serial/tests/xmodemSerialIntegration.test.cjs'
      Pin (Join-Path $work $peerTest) 'aac329830f3c2142ba361cf21e3b34f64ffccea753db5a33b5d7440fb996cba5'
      $peerBefore=[IO.File]::ReadAllText((Join-Path $work $peerTest),[Text.UTF8Encoding]::new($false))
      # Same two old Python upload peers; the third native PTY receiver
      # test is Linux-only and retains its exact Python command. It passed
      # the separate Linux native gate; don't register it on Windows.
      $peerOld="spawn('python3',[join(__dirname,'pythonXmodemPeer.py')"
      $peerNew="spawn('python.exe',[join(__dirname,'pythonXmodemPeer.py')"
      $linuxOnlyOld="test('Linux actual native PTY SerialTab receive from Python 1K sender finalizes binary on filesystem', {"
      $linuxOnlyNew="if (process.platform==='linux') "+$linuxOnlyOld
      $linuxYOnlyOld="for (const [peerName,peerPath,env] of [['Python','ymodemPeer.py','YMODEM_PEER_PATH'],['GNU rb via counted transparent relay','ymodemLrzszPeer.py','LRZSZ_RB']]) {"
      $linuxYOnlyNew="if (process.platform==='linux') "+$linuxYOnlyOld
      $linuxYRcvOld="for(const [mode,size] of [['normal',263111],['corrupt-data-once',1025],['drop-data-ack',1025],['drop-metadata-ack-c',1025]]){"
      $linuxYRcvNew="if (process.platform==='linux') "+$linuxYRcvOld
      # Windows temp path may use an 8.3 alias while the selected destination
      # is canonicalized. Require the exact full displayed Destination field.
      $canonicalOld="assert.ok(q.detail.includes(original));selected.path=replacement;selected.name='unconfirmed.bin'"
      $canonicalNew="assert.ok(q.detail.split('\n').includes('Destination: '+selected.path));selected.path=replacement;selected.name='unconfirmed.bin'"


      if([regex]::Matches($peerBefore,[regex]::Escape($peerOld)).Count -ne 2 -or [regex]::Matches($peerBefore,[regex]::Escape($linuxOnlyOld)).Count -ne 1 -or [regex]::Matches($peerBefore,[regex]::Escape($linuxYOnlyOld)).Count -ne 1 -or [regex]::Matches($peerBefore,[regex]::Escape($linuxYRcvOld)).Count -ne 1 -or [regex]::Matches($peerBefore,[regex]::Escape($canonicalOld)).Count -ne 1){throw 'Pinned Windows/Linux peer fixture normalization drift'}
      [IO.File]::WriteAllText((Join-Path $work $peerTest),$peerBefore.Replace($peerOld,$peerNew).Replace($linuxOnlyOld,$linuxOnlyNew).Replace($linuxYOnlyOld,$linuxYOnlyNew).Replace($linuxYRcvOld,$linuxYRcvNew).Replace($canonicalOld,$canonicalNew),[Text.UTF8Encoding]::new($false))
      (git.exe diff -- $peerTest) | Set-Content -LiteralPath "$logs\build-only-xmodem-python.diff" -Encoding UTF8
      Tool rc32-layout-root-source node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/profileTreeRootGroups.test.mjs')
      Assert-Tap rc32-layout-root-source 5
      Tool rc32-zreceive-source node.exe @('--test','--test-reporter=tap','tabby-serial/tests/zmodemReceive.test.mjs')
      Assert-Tap rc32-zreceive-source 13
      Tool rc35-zbatch-source node.exe @('--test','--test-reporter=tap','tabby-serial/tests/zmodemBatchUpload.test.mjs')
      Assert-Tap rc35-zbatch-source 7
      Tool rc32-ipv6-socket-source node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-ssh/test/socketAddress.test.ts')
      Assert-Tap rc32-ipv6-socket-source 1
      Tool candidate-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/closePreparation.test.ts','tabby-core/test/profileTreeWorkbench.test.mjs','tabby-serial/test/dailySessionLog.test.ts','tabby-serial/tests/serialLifecycle.test.cjs','tabby-serial/tests/xmodemRecovery.test.mjs','tabby-serial/tests/xmodemSerialIntegration.test.cjs','tabby-serial/tests/serialIntegratedStress.test.cjs','tabby-serial/tests/serialConfigStress.test.cjs','tabby-core/test/experimentalPrivacy.test.mjs','tabby-serial/tests/serialGuiProfiles.test.cjs','tabby-core/test/profileTreeSessionWorkflow.test.mjs','tabby-electron/test/localIdentityPicker.test.ts')
      Assert-Tap candidate-tests 234
      Tool rc22-native-receive-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-serial/tests/native/atomicReceiveSave.test.cjs','tabby-serial/tests/native/xmodemReceiver.test.cjs')
      Assert-Tap rc22-native-receive-tests 23
      Tool rc23-ymodem-protocol-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-serial/tests/ymodemUpload.test.mjs')
      Assert-Tap rc23-ymodem-protocol-tests 11
      Tool rc27-ymodem-receive-protocol-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-serial/tests/ymodemReceive.test.mjs')
      Assert-Tap rc27-ymodem-receive-protocol-tests 18
      # Strict CI-only V8 async backing-store sweep; original product fixture restored after test.
      $zMemory='tabby-serial/tests/zmodemUploadMemory.test.mjs'
      $zMemoryPath=Join-Path $work $zMemory
      $zMemoryOverlay=Join-Path $ci 'ci/winddeck-full-source/zmodemUploadMemory.test.mjs'
      Pin $zMemoryPath '254d9a68172631e9331a5e612655e4b7643ed8922eb54ea2a19d74e0e1704a3b'
      Pin $zMemoryOverlay '1196e16fe59a1fc51bb67b3c2cddb12bd1b11f256013d145d1167439ee0ecca8'
      try {
        Copy-Item -LiteralPath $zMemoryOverlay -Destination $zMemoryPath -Force
        Pin $zMemoryPath '1196e16fe59a1fc51bb67b3c2cddb12bd1b11f256013d145d1167439ee0ecca8'
        (git.exe diff -- $zMemory) | Set-Content -LiteralPath "$logs\build-only-zmodem-memory-sweep.diff" -Encoding UTF8
        Tool rc29-zmodem-protocol-memory node.exe @('--expose-gc','--test','--test-reporter=tap','tabby-serial/tests/zmodemUpload.test.mjs',$zMemory)
        Assert-Tap rc29-zmodem-protocol-memory 13
        $zmLines=@(Get-Content -LiteralPath "$logs\rc29-zmodem-protocol-memory.log" | Where-Object {$_ -match '^# ZMODEM_MEMORY '})
        if($zmLines.Count -ne 1){throw 'Missing exact ZMODEM memory witness'}
        $zm=($zmLines[0] -replace '^# ZMODEM_MEMORY ','') | ConvertFrom-Json
        if(!$zm.gcMeasured -or $zm.sourceBytes -ne 67108864 -or $zm.writeCount -ne 65540 -or $zm.maxWireBytes -gt 2100 -or $zm.peakSettledAdditionalArrayBuffers -ge 1048576 -or $zm.postGCArrayBuffers -ge 1048576){throw 'ZMODEM bounded memory witness failed'}
      } finally {
        git.exe checkout HEAD -- $zMemory
        if($LASTEXITCODE -ne 0){throw 'Could not restore exact Z memory fixture'}
        Pin $zMemoryPath '254d9a68172631e9331a5e612655e4b7643ed8922eb54ea2a19d74e0e1704a3b'
      }
      Tool rc23-tab-order-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/tabOrderMenu.test.mjs')
      Assert-Tap rc23-tab-order-tests 6
      Tool rc24-layout-rx-source-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/saveLayoutFolder.test.mjs','tabby-terminal/test/rxRecordTimeline.test.mjs','tabby-terminal/test/rxRecordProvenance.test.ts')
      Assert-Tap rc24-layout-rx-source-tests 29
      Tool rc24-rx-memory-challenge node.exe @('--expose-gc','tabby-terminal/test/rxRecordMemory.challenge.mjs')
      $memLines=@(Get-Content -LiteralPath "$logs\rc24-rx-memory-challenge.log" | Where-Object {$_ -match '^\{"string":'})
      if($memLines.Count -ne 1){throw 'Missing exact adversarial RX heap witness'}
      $mem=$memLines[0] | ConvertFrom-Json
      if($mem.string.records -ne 20 -or $mem.bytes.records -ne 20 -or $mem.bytes.pendingUTF8Bytes -ne 1 -or $mem.string.retainedHeapDelta -ge 8388608 -or $mem.bytes.retainedArrayBufferDelta -ge 8388608 -or $mem.bytes.retainedHeapDelta -ge 8388608){throw 'Actual large RX backing object retained'}



      # New candidate tests use the exact pinned source tree. The QuickBar
      # harness has the same Windows drive-qualified import issue as identity:
      # normalize ONLY its module URL on the runner, preserve every assertion.
      $quickTest='tabby-terminal/test/quickBar.test.cjs'
      Pin (Join-Path $work $quickTest) '1d42bae9c6139ff04b4dc12e95954d30548055a976e0b646b9f59f967ad98c47'
      $quickBefore=[IO.File]::ReadAllText((Join-Path $work $quickTest),[Text.UTF8Encoding]::new($false))
      $quickOld="await import(require.resolve('@angular/compiler'))"
      $quickNew="await import(require('node:url').pathToFileURL(require.resolve('@angular/compiler')).href)"
      if([regex]::Matches($quickBefore,[regex]::Escape($quickOld)).Count -ne 2){throw 'Pinned QuickBar test import expression drift'}
      [IO.File]::WriteAllText((Join-Path $work $quickTest),$quickBefore.Replace($quickOld,$quickNew),[Text.UTF8Encoding]::new($false))
      (git.exe diff -- $quickTest) | Set-Content -LiteralPath "$logs\build-only-quickbar-test-url.diff" -Encoding UTF8
      Tool next-enhancements node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/profileTreeOpenSessions.test.mjs','tabby-core/test/workspaceSessionStatus.test.mjs','tabby-serial/test/currentLogOpener.test.ts','tabby-serial/test/sizeRotation.test.ts','tabby-serial/tests/linuxQuickConnect.test.cjs','tabby-terminal/test/quickBar.test.cjs','tabby-serial/test/logTailPreview.test.ts')
      Assert-Tap next-enhancements 128
      Tool rc28-session-import-source node.exe @('--test','--test-reporter=tap','tabby-core/test/windTermSessionImport.test.mjs')
      Assert-Tap rc28-session-import-source 8
      Tool rc25-workspace-navigator-source node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/workspaceSessionNavigator.test.mjs')
      Assert-Tap rc25-workspace-navigator-source 5
      Tool rc24-selector-startup-di-test node.exe @('--test','--test-reporter=tap','tabby-core/test/selectorStartupDependency.test.mjs')
      Assert-Tap rc24-selector-startup-di-test 2
      Tool split-layout-lifecycle node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/splitTabDropZoneLifecycle.test.mjs')
      Assert-Tap split-layout-lifecycle 4

      # Reuse the actual frozen upstream Pug and Angular compiler, not a
      # text-only template regex; accept seven exact cases including new features.
      $compilerProbe=Join-Path $work '.mark42-template-deps.mjs'
      @'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {VERSION} from '@angular/compiler'
const require=createRequire(import.meta.url)
assert.equal(VERSION.full,'15.2.10')
assert.equal(require('pug/package.json').version,'3.0.4')
console.log('Locked actual Pug 3.0.4 and Angular compiler 15.2.10')
'@ | Set-Content -LiteralPath $compilerProbe -Encoding ASCII
      try { Tool template-deps node.exe @($compilerProbe) }
      finally { Remove-Item -LiteralPath $compilerProbe -Force }
      Tool template-compiler node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-serial/test/serialLogSettings.template.test.mjs','tabby-core/test/profileTreeOpenSessions.template.test.mjs','tabby-core/test/workspaceSessionStatus.template.test.mjs','tabby-serial/test/currentLogOpener.template.test.mjs','tabby-core/test/winddeckWorkbench.template.test.mjs')
      Assert-Tap template-compiler 13
      Tool workspace-connection node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/workspaceConnection.test.mjs')
      Assert-Tap workspace-connection 9
      Tool rc7-new-feature-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/profileTreeKeyboardNavigation.test.mjs','tabby-terminal/test/pasteConfirmation.test.ts','tabby-terminal/test/cliPasteConfirmation.test.cjs','tabby-serial/test/serialXmodem1k.template.test.mjs','build/test/cliArgumentNormalization.test.cjs')
      Assert-Tap rc7-new-feature-tests 45
      # CI-only drive-qualified ESM import URL normalization; no assertions changed.
      $browseTest='tabby-terminal/test/logBrowseMode.test.cjs'
      Pin (Join-Path $work $browseTest) 'e62bde11c4b0b26c7191f33e9f863b1bd8f520a19fc5b0c17f73e0b965d94b58'
      $browseBefore=[IO.File]::ReadAllText((Join-Path $work $browseTest),[Text.UTF8Encoding]::new($false))
      if([regex]::Matches($browseBefore,[regex]::Escape($quickOld)).Count -ne 1){throw 'Pinned log browsing import expression drift'}
      # The extraction-style RC8 test creates only SerialSession.handleReceivedBytes.
      # Model the new RX counter/refresh observer as a fixture dependency, not a product change.
      $receiverOld="    const receiver=new Receive();receiver.xmodem={splitReceive:ordinary=>({protocol:Buffer.alloc(0),ordinary})}"
      $receiverNew=$receiverOld+";receiver.rxBytes=0;let trafficRefreshes=0;receiver.scheduleTrafficRefresh=()=>{assert.equal(receiver.rxBytes,6);trafficRefreshes++}"
      $callOld="    receiver.handleReceivedBytes(Buffer.from('SERIAL'),new Date(0))"
      $callNew=$callOld+";assert.equal(receiver.rxBytes,6);assert.equal(trafficRefreshes,1)"
      if([regex]::Matches($browseBefore,[regex]::Escape($receiverOld)).Count -ne 1 -or [regex]::Matches($browseBefore,[regex]::Escape($callOld)).Count -ne 1){throw 'Pinned extraction mock drift'}
      $browseAdapted=$browseBefore.Replace($quickOld,$quickNew).Replace($receiverOld,$receiverNew).Replace($callOld,$callNew)
      [IO.File]::WriteAllText((Join-Path $work $browseTest),$browseAdapted,[Text.UTF8Encoding]::new($false))
      (git.exe diff -- $browseTest) | Set-Content -LiteralPath "$logs\build-only-log-browse-test-url.diff" -Encoding UTF8
      Tool rc8-interaction-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-terminal/test/logBrowseMode.test.cjs','tabby-core/test/profileTreeProfileLinks.test.mjs')
      Assert-Tap rc8-interaction-tests 13
      Tool rc9-recording-entry-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-serial/test/recordingEntry.test.ts','tabby-serial/test/currentLogOpener.template.test.mjs')
      Assert-Tap rc9-recording-entry-tests 16
      Tool rc10-log-format-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-serial/test/logFormat.test.ts')
      Assert-Tap rc10-log-format-tests 15
      Tool rc10-session-management-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/profileTreeManagement.test.mjs','tabby-core/test/profileTreeFolderVisibility.test.mjs')
      Assert-Tap rc10-session-management-tests 15
      Tool rc11-explorer-and-search-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/profileTreeExplorerMenu.test.mjs','tabby-terminal/test/sessionSearchEntry.test.mjs')
      Assert-Tap rc11-explorer-and-search-tests 20
      Tool rc12-focus-layout-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/workspaceFocusLayout.test.mjs')
      Assert-Tap rc12-focus-layout-tests 6
      # CI-only test mock compatibility with actual production picker focus
      # guard; preserve all old assertions and add visible/hidden guard checks.
      $addressTest='tabby-core/test/workspaceAddressEntry.test.mjs'
      $addressPath=Join-Path $work $addressTest
      $addressOverlay=Join-Path $ci 'ci/winddeck-full-source/workspaceAddressEntry.test.mjs'
      Pin $addressPath '1255d0eaeab06d378571446ab89882d94404ddedd060644be3b88abf0e27e9e2'
      Pin $addressOverlay '1255d0eaeab06d378571446ab89882d94404ddedd060644be3b88abf0e27e9e2'
      $addressBefore=[IO.File]::ReadAllBytes($addressPath)
      try {
        Copy-Item -LiteralPath $addressOverlay -Destination $addressPath -Force
        Pin $addressPath '1255d0eaeab06d378571446ab89882d94404ddedd060644be3b88abf0e27e9e2'
        (git.exe diff -- $addressTest) | Set-Content -LiteralPath "$logs\build-only-address-picker-focus-mock.diff" -Encoding UTF8
        Tool rc13-session-address-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/workspaceSessionAddress.test.mjs','tabby-core/test/workspaceAddressEntry.test.mjs')
        Assert-Tap rc13-session-address-tests 16
      } finally {
        [IO.File]::WriteAllBytes($addressPath,$addressBefore)
        Pin $addressPath '1255d0eaeab06d378571446ab89882d94404ddedd060644be3b88abf0e27e9e2'
      }
      Tool rc13-form-focus-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/hotkeysFormFocus.test.mjs')
      Tool rc30-address-prefill-source node.exe @('--test','--test-reporter=tap','tabby-core/test/workspaceAddressPrefill.test.mjs')
      Assert-Tap rc30-address-prefill-source 6
      Tool rc31-spatial-pane-source node.exe @('--test','--test-reporter=tap','tabby-core/test/workspaceSpatialPane.test.mjs')
      Assert-Tap rc31-spatial-pane-source 4
      Tool rc34-auto-hide-source node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/workspaceSidebarAutoHide.test.mjs')
      Assert-Tap rc34-auto-hide-source 5
      Tool rc35-floating-source node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/workspaceFloatingSidebar.test.mjs')
      Assert-Tap rc35-floating-source 4
      Assert-Tap rc13-form-focus-tests 1
      Tool rc13-navigation-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-terminal/test/navigationHotkeys.test.mjs')
      Assert-Tap rc13-navigation-tests 3
      Tool rc14-workflow-tests node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','--test','--test-reporter=tap','tabby-core/test/workspaceSidebarDock.test.mjs','tabby-core/test/openSessionFinder.test.mjs')
      Assert-Tap rc14-workflow-tests 11

      # Real Angular JIT KeyEventsPlugin gate: test actual trusted keyboard
      # dispatch, not a manually wired search-panel event adapter.
      $browserCandidates=@("$env:ProgramFiles\Google\Chrome\Application\chrome.exe","${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe","${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe","$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe")
      $browser=$browserCandidates | Where-Object {Test-Path -LiteralPath $_ -PathType Leaf} | Select-Object -First 1
      if(!$browser){throw 'Expected existing Windows Chrome or Edge for actual JIT acceptance'}
      (Get-Item -LiteralPath $browser).VersionInfo.FileVersion | Set-Content -LiteralPath "$logs\rc21-browser-version.log" -Encoding ASCII
      $env:CHROMIUM_EXECUTABLE=$browser
      $jitLinks=@()
      $xtermScope=Join-Path $work 'node_modules\@xterm'
      $createdXtermScope=$false
      try {
        if(!(Test-Path -LiteralPath $xtermScope -PathType Container)){
          New-Item -ItemType Directory -Path $xtermScope | Out-Null
          $createdXtermScope=$true
        }
        $xtermVersions=[ordered]@{'xterm'='6.0.0';'addon-search'='0.16.0';'addon-webgl'='0.19.0'}
        foreach($name in $xtermVersions.Keys){
          $link=Join-Path $xtermScope $name
          $target=Join-Path $tools ('node_modules\@xterm\'+$name)
          if(!(Test-Path -LiteralPath $link -PathType Container)){
            if(!(Test-Path -LiteralPath $target -PathType Container)){throw "Missing pinned CI xterm fixture dependency: $name"}
            New-Item -ItemType Junction -Path $link -Target $target | Out-Null
            $jitLinks+=@($link)
          }
          $meta=Get-Content -LiteralPath (Join-Path $link 'package.json') -Raw | ConvertFrom-Json
          if($meta.version -cne $xtermVersions[$name]){throw "Wrong locked xterm fixture dependency: $name"}
        }
        if(!(Test-Path -LiteralPath (Join-Path $xtermScope 'xterm\css\xterm.css') -PathType Leaf)){throw 'Missing locked xterm CSS fixture file'}
        $sassFile=Join-Path $work 'node_modules\sass\package.json'
        if(!(Test-Path -LiteralPath $sassFile -PathType Leaf) -or (Get-Content -LiteralPath $sassFile -Raw | ConvertFrom-Json).version -cne '1.104.1'){throw 'Missing root locked Sass fixture dependency'}

        $fuzzyLink=Join-Path $work 'node_modules\fuzzy-search'
        $fuzzyTarget=Join-Path $tools 'node_modules\fuzzy-search'
        if(!(Test-Path -LiteralPath $fuzzyLink)){
          if(!(Test-Path -LiteralPath $fuzzyTarget -PathType Container)){throw 'Missing locked fuzzy-search JIT fixture dependency'}
          New-Item -ItemType Junction -Path $fuzzyLink -Target $fuzzyTarget | Out-Null
          $jitLinks+=@($fuzzyLink)
        }
        if((Get-Content -LiteralPath (Join-Path $fuzzyLink 'package.json') -Raw | ConvertFrom-Json).version -cne '3.3.0'){throw 'Wrong locked fuzzy-search JIT fixture dependency'}
        $uuidLink=Join-Path $work 'node_modules\uuid'
        $uuidTarget=Join-Path $tools 'node_modules\uuid'
        if(!(Test-Path -LiteralPath $uuidLink)){
          if(!(Test-Path -LiteralPath $uuidTarget -PathType Container)){throw 'Missing locked uuid JIT fixture dependency'}
          New-Item -ItemType Junction -Path $uuidLink -Target $uuidTarget | Out-Null
          $jitLinks+=@($uuidLink)
        }
        if((Get-Content -LiteralPath (Join-Path $uuidLink 'package.json') -Raw | ConvertFrom-Json).version -cne '9.0.1'){throw 'Wrong locked uuid JIT fixture dependency'}
        foreach($name in 'esbuild','playwright-core','bootstrap'){
          $link=Join-Path $work ('node_modules\'+$name)
          $target=Join-Path $tools ('node_modules\'+$name)
          if(Test-Path -LiteralPath $link){throw "Unexpected pre-existing source JIT tool path: $name"}
          if(!(Test-Path -LiteralPath $target -PathType Container)){throw "Missing pinned CI tool: $name"}
          # Rename's actual JIT fixture reads CSS from root node_modules;
          # product bootstrap lives in tabby-core's separate lock. Use that
          # exact locked 5.3.8 as an isolated fixture dependency only.
          if($name -eq 'bootstrap'){
            $meta=Get-Content -LiteralPath (Join-Path $target 'package.json') -Raw | ConvertFrom-Json
            if($meta.version -cne '5.3.8' -or !(Test-Path -LiteralPath (Join-Path $target 'dist\css\bootstrap.min.css') -PathType Leaf)){throw 'Wrong locked Bootstrap CSS dependency for the JIT fixture'}
          }
          New-Item -ItemType Junction -Path $link -Target $target | Out-Null
          $jitLinks+=@($link)
        }
        Tool rc21-search-control-jit node.exe @('tabby-terminal/test/searchControlFocus.browser.mjs')
        $jitLines=@(Get-Content -LiteralPath "$logs\rc21-search-control-jit.log" | Where-Object {$_ -match '^\{"markTX":'})
        if($jitLines.Count -ne 1){throw 'Expected exactly one actual JIT JSON witness'}
        $jit=$jitLines[0] | ConvertFrom-Json
        foreach($name in 'markTX','pinTX','unpinTX','closeTX','errors'){if(@($jit.$name).Count -ne 0){throw "Unexpected actual JIT witness: $name"}}
        if(($jit.positive -join ',') -ne '27,91,72,27,91,70,3' -or $jit.after.next -ne ($jit.before.next+1) -or $jit.after.previous -ne ($jit.before.previous+1) -or $jit.normalAfter.next -ne ($jit.normalBefore.next+1) -or $jit.normalAfter.previous -ne ($jit.normalBefore.previous+1)){throw 'Actual JIT navigation/positive TX gate failed'}
        Tool rc22-live-rename-jit node.exe @('tabby-core/test/liveSessionRename.browser.mjs')
        $renameLines=@(Get-Content -LiteralPath "$logs\rc22-live-rename-jit.log" | Where-Object {$_ -match '^\{"pass":true,"realAngularModal":'})
        if($renameLines.Count -ne 1){throw 'Expected one actual JIT live rename witness'}
        $rename=$renameLines[0] | ConvertFrom-Json
        foreach($name in 'pass','realAngularModal','actualMenuAndAppRename','exactIdentity','staleMoveReplacementRejected','localKeys','terminalPositiveControl'){if($rename.$name -ne $true){throw "Missing actual JIT rename witness: $name"}}
        if($rename.result.tx.Count -ne 2 -or ($rename.result.tx.id -join ',') -cne 'home,end' -or ($rename.result.tx.target -join ',') -cne 'b,b'){throw 'Actual rename modal leaked terminal TX or lost positive control'}
        Tool rc23-mark-manager-jit node.exe @('tabby-terminal/test/pinnedMarkManager.browser.mjs')
        $markLines=@(Get-Content -LiteralPath "$logs\rc23-mark-manager-jit.log" | Where-Object {$_ -match '^\{"angular":"PASS"'})
        if($markLines.Count -ne 1){throw 'Missing actual JIT per-pattern mark manager witness'}
        $mark=$markLines[0] | ConvertFrom-Json
        foreach($name in 'dense10k','literalRegexMarkCap','outsideCapUnknownIndex','invalidRegexClears','markLiteralPreservesRegex','pinnedPartialCounts','resizePaneIsolation'){if($mark.searchCapEvidence.$name -ne $true){throw "Missing RC34 bounded search witness $name"}}
        foreach($key in 'angular','perPattern','paneIsolation','zeroTX'){if($mark.$key -cne 'PASS'){throw "Wrong actual JIT mark-manager witness: $key"}}
        if(($mark.visualWidths -join ',') -cne '1280,800,640' -or @($mark.errors).Count -ne 0 -or $mark.positive.Count -ne 1 -or $mark.positive[0].id -cne 'A2' -or ($mark.positive[0].bytes -join ',') -cne '113'){throw 'Actual JIT mark manager local focus/width/positive gate failed'}
        if($mark.gpu.available -and ($mark.gpu.before -join ',') -cne ($mark.gpu.after -join ',')){throw 'WebGL marker IDs changed on recovery'}
        if($mark.findPinnedLiteral -cne 'PASS' -or !$mark.findHeldCrossingNoTX -or !$mark.findHeldCloseNoTX -or !$mark.findWindowBlurNoAction -or !$mark.findOptionsRestore -or @($mark.freshAfterFindHold).Count -ne 1 -or $mark.freshAfterFindHold[0].id -cne 'A' -or ($mark.freshAfterFindHold[0].bytes -join ',') -cne '13'){throw 'RC31 exact pinned Find and local key/option restore witness missing'}
        Tool rc23-quickbar-transfer-jit node.exe @('tabby-terminal/test/quickBar.browser.mjs')
        $quickOutput=Get-Content -LiteralPath "$logs\rc23-quickbar-transfer-jit.log" -Raw
        if(@(Get-Content -LiteralPath "$logs\rc23-quickbar-transfer-jit.log" | Where-Object {$_ -ceq 'QUICKBAR_ONEKEY_PASS: trusted group authoring, exact wire preview, no TX until Save+Send, cancel/reconnect zero TX and UTF-8+Enter exact single target'}).Count -ne 1){throw 'Missing exact RC33 OneKey witness'}
        if($quickOutput -notmatch 'QuickBar Angular Chromium trusted editor/reorder/native confirm/group keys, zero unintended TX' -or $quickOutput -notmatch 'importedGroupReload: true' -or $quickOutput -notmatch 'focusPreserved: true'){throw 'Missing actual JIT QuickBar transfer/reload/local focus witness'}
        Tool rc23-tab-order-jit node.exe @('tabby-core/test/tabOrderMenu.browser.mjs')
        $orderLines=@(Get-Content -LiteralPath "$logs\rc23-tab-order-jit.log" | Where-Object {$_ -match '^\{"pass":true,"actualAngularContextmenu":'})
        if($orderLines.Count -ne 1){throw 'Missing actual JIT tab order witness'}
        $order=$orderLines[0] | ConvertFrom-Json
        foreach($name in 'pass','actualAngularContextmenu','actualCommandMapping','pinnedBoundary','inactivePreserved','restart','staleRejected','terminalPositiveControl'){if($order.$name -ne $true){throw "Missing actual JIT tab order witness: $name"}}
        if($order.result.tx.Count -ne 2 -or ($order.result.tx.target -join ',') -cne 'A2,A2' -or ($order.result.tx.id -join ',') -cne 'home,end'){throw 'Actual JIT tab-order local keys/positive terminal witness failed'}
        Tool rc24-layout-folder-jit node.exe @('tabby-core/test/saveLayoutFolder.browser.mjs')
        $layoutLines=@(Get-Content -LiteralPath "$logs\rc24-layout-folder-jit.log" | Where-Object {$_ -match '^\{"pass":true,'})
        if($layoutLines.Count -ne 2){throw 'Missing actual UI layout and held key scope witnesses'}
        $savedLayout=$layoutLines[0] | ConvertFrom-Json
        $layoutKeys=$layoutLines[1] | ConvertFrom-Json
        foreach($name in 'pass','staleRootLayoutFolderRejected','asyncCaptureRejected','legacyUngrouped','persistedReload','noHistory','unrecoverableRejected','actualConfigProxyDetached','transientTopologyCapturedExactly','inlinePasswordRejected','unsafeTokenRejected'){if($savedLayout.$name -ne $true){throw "Missing exact saved-layout source gate $name"}}
        if(($savedLayout.restored.ids -join ',') -cne 'A1,A2,A3' -or $savedLayout.restored.orientation -cne 'h' -or $savedLayout.restored.inner.orientation -cne 'v'){throw 'Actual saved-layout topology differs'}
        foreach($name in 'pass','actualNgbModalXterm','focusBlurRelease','realOutsideXtermFocus','syntheticReleaseRejected','sameKeyRecovery','forcedCloseQuarantine'){if($layoutKeys.$name -ne $true){throw "Missing actual layout held-key proof $name"}}
        if($layoutKeys.crossClosingChords -ne 5 -or $layoutKeys.heldClickGuard -ne 3 -or $layoutKeys.crossBlurChords -ne 4){throw 'Actual layout cross-key matrix incomplete'}
        # RC25 exact fixture itself requires platform-specific clipboard line endings.
        Tool rc24-rx-record-jit node.exe @('tabby-terminal/test/rxRecordView.browser.mjs')
        $rxLines=@(Get-Content -LiteralPath "$logs\rc24-rx-record-jit.log" | Where-Object {$_ -match '^\{"angular":"PASS"'})
        if($rxLines.Count -ne 1){throw 'Missing real RX record JIT result'}
        $rx=$rxLines[0] | ConvertFrom-Json
        foreach($name in 'panePreferenceReopen','independentPanes','noCaptureInheritance','copyDisplayedFrozenText','clipboardDeniedNoTX'){if($rx.copyPreferenceEvidence.$name -ne $true){throw "Missing RC33 RX copy/pane preference witness $name"}}
        foreach($name in 'localUTCElapsedHidden','immutableIdentity','holdCaptureResume','findReformattedOffsets','releaseOnlyAndHeldDestroyZeroTX'){if($rx.timestampModes.$name -ne $true){throw "Missing RC32 timestamp witness $name"}}
        foreach($name in 'angular','recordIdentity','focusAndClipboard','reflowResetAlt','paneReconnect','pauseClose','zeroTX'){if($rx.$name -cne 'PASS'){throw "Missing exact RX record witness $name"}}
        foreach($name in 'positiveQ','positiveEnter','pointerHeld','blurHeld','externalDestroyHeld','freshSameKey'){if($rx.$name -ne $true){throw "Missing actual RX local key safety $name"}}
        if($rx.crossKeys.Count -ne 6 -or @($rx.errors).Count -ne 0 -or $rx.sustained.recordsPerPane -ne 1200 -or $rx.focusProtocol.Count -ne $rx.baselineFocusProtocol.Count){throw 'RX cross-key/stream actual witness incomplete'}
        $find=$rx.findEvidence
        foreach($name in 'exactRecordClipboard','wrapAndReveal','frozenRefresh','caseAndUnicodeLiteral','perPaneAndGeneration','heldAndBlurZeroTX','caseKeyboardReleaseOnly'){if($find.$name -ne $true){throw "Missing actual RC25 RX Find witness: $name"}}
        foreach($name in 'escape','terminalFocus','physicalModifierChange','collapseFind','otherPaneBlur','externalDestroyAndReopenTwoKeys','lostReleaseFreshCode','combinedClosingKey'){if($find.heldPrintableEvidence.$name -ne $true){throw "Missing true RC25 held query key guard: $name"}}
        if($find.boundedMatchingRecords -ne 1024 -or $find.renderedUnits -le 0 -or ($find.heldPrintableEvidence.positiveBytes -join ',') -cne '97,122,103'){throw 'RC25 bounded RX Find or deliberate terminal proof missing'}
        Tool rc25-workspace-navigator-jit node.exe @('tabby-core/test/workspaceSessionNavigator.browser.mjs')
        $navLines=@(Get-Content -LiteralPath "$logs\rc25-workspace-navigator-jit.log" | Where-Object {$_ -match '^\{"pass":true,"scopeCounts":'})
        if($navLines.Count -ne 1){throw 'Missing exact RC25 navigator JIT witness'}
        $nav=$navLines[0] | ConvertFrom-Json
        $navText=Get-Content -LiteralPath "$logs\rc25-workspace-navigator-jit.log" -Raw
        if($navText -notmatch 'SAVED_SSH_CONNECT_PASS: separate trusted action, confirmed exact profile only, host-key/blacklist/stale/away-back rejection, no credentials shown, old terminal zero TX' -or $navText -notmatch 'RC34_DRAWER_NAVIGATOR_PASS: actual pinned/revealed/hidden inert tree, live Focus remains enabled, stale hide rejection, direct Locate, same mounted DOM and zero TX'){throw 'Missing RC34 exact saved navigator/drawer witness'}
        foreach($name in 'pass','mixedProtocol','staleIdentityRejected','hiddenFilterLocateDisabled','liveExactSelection','savedLocateNoFocusChange','heldKeysNoTX','launcherCrossKeysNoTX','heldPrintableNoTX','sameCodeRecovery','forcedCloseNoTX','renderedBound200'){if($nav.$name -ne $true){throw "Missing RC25 navigator JIT gate: $name"}}
        if(($nav.scopeCounts -join ',') -cne '3,5,5,7' -or $nav.positiveHex -cne '7a'){throw 'RC25 navigator source scope or deliberate TX mismatch'}
        Tool rc25-quickbar-modify-jit node.exe @('tabby-terminal/test/quickBarModify.browser.mjs')
        $modLines=@(Get-Content -LiteralPath "$logs\rc25-quickbar-modify-jit.log" | Where-Object {$_ -match '^\{"pass":true,"multilineLocalDraft":'})
        if($modLines.Count -ne 1){throw 'Missing exact RC25 QuickBar direct Modify JIT witness'}
        $mod=$modLines[0] | ConvertFrom-Json
        foreach($name in 'pass','heldCopyZero','offlineEdit','heldMouseCancel','crossBlurOutside','sameKeyRecovery','forcedCloseGuard','seededOpenerGuard','pencilAllKeysTransferred','pencilOutsideFreshNative','failedOpenRetainsOwnership','syntheticReleaseRejected','persisted'){if($mod.$name -ne $true){throw "Missing RC25 direct Modify JIT gate: $name"}}
        if($mod.trustedEvents -ne 97 -or ($mod.explicitBytes -join ',') -cne '101,99,104,111,32,78,69,87,13' -or @($mod.otherPeer).Count -ne 0){throw 'RC25 direct Modify source exact TX/repeat witness missing'}
        foreach($name in 'removeDraftCancel','removeHeldOutsideZero','removeForcedCloseZero','removeStaleRejected','removePersists','emptyGroupPreserved'){if($mod.$name -ne $true){throw "Missing RC26 direct Remove JIT gate: $name"}}
        if($mod.removeTrustedEvents -lt 10){throw 'RC26 direct Remove trusted held-key witness missing'}
        foreach($name in 'multilineLocalDraft','multilineHeldOutsideZero','multilineForcedCloseZero','multilineStaleRejected','multilinePersists'){if($mod.$name -ne $true){throw "Missing RC28 multiline JIT witness: $name"}}
        if($mod.multilineTrustedEvents -lt 20 -or ($mod.multilineExactBytes -join ',') -cne '101,99,104,111,32,108,105,116,101,114,97,108,32,92,110,13,10,228,184,173,230,150,135,240,159,153,130,13,10,108,97,115,116,92,13,10' -or @($mod.multilineOtherPeer).Count -ne 0){throw 'RC28 multiline exact wire/declaration proof missing'}

        Tool rc26-log-tail-find-jit node.exe @('--experimental-strip-types','--import','./scripts/test-register.mjs','tabby-serial/test/logTailPreview.browser.mjs')
        $tailLines=@(Get-Content -LiteralPath "$logs\rc26-log-tail-find-jit.log" | Where-Object {$_ -match '^\{"pass":true,"widths":'})
        if($tailLines.Count -ne 1){throw 'Missing exact RC26 persisted log-tail Find JIT witness'}
        $tail=$tailLines[0] | ConvertFrom-Json
        foreach($name in 'exactAnchor','retainedQuery','foundExactUTF8','noMatchEdge','heldScanNoTX'){if($tail.boundedPageScanEvidence.$name -ne $true){throw "Missing RC34 bounded log scan $name"}}
        if($tail.boundedPageScanEvidence.reads -ne 2){throw 'RC34 anchored log scan physical read count drift'}
        if(!$tail.pass -or !$tail.find -or ($tail.widths -join ',') -cne '800,1280' -or $tail.explicitReads -ne 7 -or $tail.terminalUnintendedTX -ne 0 -or $tail.capped -ne 4096 -or $tail.largeSnapshotBytes -le 0 -or $tail.largeSnapshotBytes -gt 65536 -or $tail.queryEditP95ms -le 0 -or $tail.queryEditP95ms -ge 500){throw 'RC26 persisted log-tail bounded read, search or local key evidence absent'}
        if($tail.explicitPageReads -ne 4 -or !$tail.anchoredPageFind -or !$tail.pageClipboard -or !$tail.heldPageActivationNoTX){throw 'RC28 bounded anchored log-page/clipboard/held key proof missing'}
        if($tail.explicitJumpReads -ne 2 -or !$tail.anchoredDirectJump -or !$tail.heldJumpNoTX){throw 'RC30 direct owned log jump/held key proof missing'}
        Tool rc31-spatial-pane-jit node.exe @('tabby-core/test/workspaceSpatialPane.browser.mjs')
        Tool rc35-floating-jit node.exe @('tabby-core/test/workspaceFloatingSidebar.browser.mjs')
        if(@(Get-Content -LiteralPath "$logs\rc35-floating-jit.log" | Where-Object {$_ -ceq 'PASS real Angular/Pug + xterm floating panel: pointer preview/bounds/commit, blur cancel rollback, no TX/selection, same mounted DOM and buffer, close/Escape/re-dock, narrow/fullscreen/restart'}).Count -ne 1){throw 'Missing RC35 floating sidebar actual witness'}
        Tool rc35-log-context-jit node.exe @('tabby-serial/test/logFormatContext.browser.mjs')
        $context=Get-Content -LiteralPath "$logs\rc35-log-context-jit.log" -Raw | ConvertFrom-Json
        foreach($name in 'pass','serialContext','preset','sshSaved','sshLive','invalid','zeroTX'){if($context.$name -ne $true){throw "Missing contextual log format evidence $name"}}
        if($context.errors -ne 0){throw 'RC35 contextual format errors'}
        Tool rc35-terminal-reader-union-jit node.exe @('--import','./scripts/test-register.mjs','tabby-terminal/test/terminalReaderIntegration.browser.mjs')
        $readers=Get-Content -LiteralPath "$logs\rc35-terminal-reader-union-jit.log" -Raw | ConvertFrom-Json
        foreach($name in 'pass','samePane','rxModeCopy','search','logCrossPage','reconnect','midnight','heldAcrossToolsZeroTX','writerExactByteCount'){if($readers.$name -ne $true){throw "Missing RC35 combined reader witness $name"}}
        if($readers.writerBytes -ne 65603 -or $readers.rawTextSHA256 -cne 'fba4d958ad35e44094e4ccd328d5e6e2b9d577279d463e5c74c453895afbe899' -or $readers.errors -ne 0 -or ($readers.freshTerminalTX -join ',') -cne '113'){throw 'RC35 combined reader exact byte/hash/zero TX witness drift'}
        Tool rc34-auto-hide-jit node.exe @('tabby-core/test/workspaceSidebarAutoHide.browser.mjs')
        if(@(Get-Content -LiteralPath "$logs\rc34-auto-hide-jit.log" | Where-Object {$_ -ceq 'PASS actual drawer/rail + xterm: pin, hidden inert, reveal without viewport/cols reflow, left/right, held Escape zero TX, outside pointer preserves exactly typed bytes, focus/fullscreen, restart persistence'}).Count -ne 1){throw 'Missing RC34 drawer xterm witness'}
        Tool rc34-sftp-copy-jit node.exe @('tabby-ssh/test/sftpKeyboard.browser.mjs')
        if(@(Get-Content -LiteralPath "$logs\rc34-sftp-copy-jit.log" | Where-Object {$_ -ceq 'SFTP_CLIPBOARD_PATH_PASS: trusted copy controls, exact raw and POSIX quoted path, invalid/stale/disconnected writes rejected, no network reads during copy, zero terminal TX'}).Count -ne 1){throw 'Missing RC34 exact SFTP clipboard witness'}
        Tool rc34-legacy-address-jit node.exe @('tabby-core/test/workspaceSessionAddress.browser.mjs')
        $legacyAddress=@(Get-Content -LiteralPath "$logs\rc34-legacy-address-jit.log" | Where-Object {$_ -match '^\{"pass":true,"realAngular":true'})
        if($legacyAddress.Count -ne 1){throw 'Missing legacy exact workspace address witness'}
        $legacyAddress=$legacyAddress[0] | ConvertFrom-Json
        if(!$legacyAddress.realRootAndTreePug -or !$legacyAddress.exactSameNameGroupsAndTypes -or !$legacyAddress.staleSplitNoScroll -or !$legacyAddress.dockMountedExactSavedIdentity -or $legacyAddress.launches -ne 0 -or $legacyAddress.networkConnectionRequests -ne 0){throw 'Legacy actual address witness failed'}
        Tool rc34-legacy-focus-jit node.exe @('tabby-core/test/workspaceFocusLayout.browser.mjs')
        $legacyFocus=Get-Content -LiteralPath "$logs\rc34-legacy-focus-jit.log" -Raw | ConvertFrom-Json
        if(!$legacyFocus.passed -or !$legacyFocus.actualPug -or !$legacyFocus.actualAngular -or !$legacyFocus.dockMax600AndExact840 -or !$legacyFocus.menuGuards -or !$legacyFocus.dockRestartRestores -or !$legacyFocus.terminalInputNotIntercepted){throw 'Legacy actual focus/layout witness failed'}
        Tool rc34-legacy-profilelinks-jit node.exe @('tabby-core/test/profileTreeProfileLinks.browser.mjs')
        $legacyLinks=Get-Content -LiteralPath "$logs\rc34-legacy-profilelinks-jit.log" -Raw | ConvertFrom-Json
        if(!$legacyLinks.passed -or !$legacyLinks.actualPug -or !$legacyLinks.actualAngular -or !$legacyLinks.highlightedExactProfile -or !$legacyLinks.splitPaneCycle -or !$legacyLinks.staleMenuAndDialogBlocked -or !$legacyLinks.asyncCloseBoundary -or !$legacyLinks.splitSiblingRetained){throw 'Legacy actual profile link witness failed'}
        Tool rc34-legacy-profilemanagement-jit node.exe @('tabby-core/test/profileTreeManagement.browser.mjs')
        $legacyMgmt=Get-Content -LiteralPath "$logs\rc34-legacy-profilemanagement-jit.log" -Raw | ConvertFrom-Json
        if(!$legacyMgmt.passed -or !$legacyMgmt.actualPug -or !$legacyMgmt.actualAngular -or !$legacyMgmt.exactDuplication -or !$legacyMgmt.moveCancelAndSave -or !$legacyMgmt.hideCancelAndShow -or $legacyMgmt.managementAutolaunches -ne 0 -or $legacyMgmt.explicitRunLaunches -ne 1){throw 'Legacy actual profile management witness failed'}
        Tool rc33-paste-safety-jit node.exe @('tabby-terminal/test/pasteSafety.browser.mjs')
        if(@(Get-Content -LiteralPath "$logs\rc33-paste-safety-jit.log" | Where-Object {$_ -ceq 'CLIPBOARD_SAFETY_BROWSER_PASS trusted xterm native clipboard + mapped shortcut, controls cancel/approve, bracket marker refusal, multiline framing, stale target, local input unchanged, no duplicate TX'}).Count -ne 1){throw 'Missing RC33 exact trusted clipboard guard witness'}
        Tool rc33-sidebar-window-focus-jit node.exe @('tabby-terminal/test/sidebarWindowFocus.browser.mjs')
        $sidebarLines=@(Get-Content -LiteralPath "$logs\rc33-sidebar-window-focus-jit.log" | Where-Object {$_ -match '^\{"actualXterm":true,"exactAppWindowFocusCallback":true'})
        if($sidebarLines.Count -ne 1){throw 'Missing actual sidebar window focus guard proof'}
        $sidebar=$sidebarLines[0] | ConvertFrom-Json
        foreach($name in 'actualXterm','exactAppWindowFocusCallback','simulatedHostWindowFocus','trustedLocalCopy','localSelectionPreserved','trustedLocalBackspace','localNoTX','queuedOwnerRevalidated','existingAddressQuickbarModalPreserved','hiddenAndDetachedEditorReleased'){if($sidebar.$name -ne $true){throw "Missing sidebar focus witness $name"}}
        if($sidebar.exactClipboard -cne 'RC24_FORM' -or ($sidebar.explicitPaneB -join ',') -cne '122' -or ($sidebar.explicitPaneA -join ',') -cne '113' -or @($sidebar.errors).Count -ne 0){throw 'Sidebar window focus actual clipboard/TX/error witness drift'}
        Tool rc34-hotkey-pointer-reactivity-jit node.exe @('tabby-settings/test/multiHotkeyPointer.browser.mjs')
        if(@(Get-Content -LiteralPath "$logs\rc34-hotkey-pointer-reactivity-jit.log" | Where-Object {$_ -ceq 'hotkey-pointer-reactivity: 6 actual trusted gestures; exact removal/edit/add/duplicates/multi-stroke, zero terminal input, zero page errors'}).Count -ne 1){throw 'Missing actual hotkey pointer reactivity exact trusted witness'}
        Tool rc33-search-escape-animation-jit node.exe @('tabby-terminal/test/searchEscapeAnimation.browser.mjs')
        $escapeLines=@(Get-Content -LiteralPath "$logs\rc33-search-escape-animation-jit.log" | Where-Object {$_ -match '^\{"actualAngularAnimation":true,"actualXterm":true'})
        if($escapeLines.Count -ne 1){throw 'Missing actual search Escape animation focus proof'}
        $escape=$escapeLines[0] | ConvertFrom-Json
        foreach($name in 'actualAngularAnimation','actualXterm','heldEscapeNoTX','closeIconTrusted','outsidePointerCancelled','externalFocusPreserved','paneChangePreserved','reopenPreserved','disabledAnimationRestored','windowBlurCancelled','syntheticWindowBlur','destroyCancelled'){if($escape.$name -ne $true){throw "Missing search Escape focus witness $name"}}
        if(($escape.freshExactA -join ',') -cne '113' -or @($escape.errors).Count -ne 0){throw 'Search Escape ordinary TX or browser error evidence drift'}
        Tool rc33-paste-lifecycle-jit node.exe @('tabby-terminal/test/pasteLifecycleAngular.browser.mjs')
        $lifecycleLines=@(Get-Content -LiteralPath "$logs\rc33-paste-lifecycle-jit.log" | Where-Object {$_ -match '^\{"pass":true,"actualAngularDynamicViewChild":true'})
        if($lifecycleLines.Count -ne 1){throw 'Missing actual Angular ViewChild lifecycle proof'}
        $lifecycle=$lifecycleLines[0] | ConvertFrom-Json
        foreach($name in 'pass','actualAngularDynamicViewChild','actualNgOnInitAndAttach','realXterm','ordinaryInsertTextAndKey','nativePasteControls','localSiblingUntouched','reattachNoDuplicate','staleFocusedAndPreAttachDestroy','validDelayedFocus','lateInputAndListenerCleanup'){if($lifecycle.$name -ne $true){throw "Missing terminal lifecycle proof $name"}}
        if($lifecycle.txA -ne 26 -or ($lifecycle.txD -join ',') -cne '68'){throw 'Terminal lifecycle ordinary TX evidence drift'}
        Tool rc32-layout-root-jit node.exe @('tabby-core/test/profileTreeRootGroups.browser.mjs')
        if(@(Get-Content -LiteralPath "$logs\rc32-layout-root-jit.log" | Where-Object {$_ -ceq 'PASS actual group section: collapse/expand preserves row identity and focus, trusted root drag/preview, hidden root order, cross-pin/outside/stale abort, pane click, zero TX'}).Count -ne 1){throw 'Missing exact RC32 grouped sidebar drag witness'}
        $spatialLines=@(Get-Content -LiteralPath "$logs\rc31-spatial-pane-jit.log" | Where-Object {$_ -match '^\{"pass":true,"actualAngularDropdown":'})
        if($spatialLines.Count -ne 1){throw 'Missing RC31 spatial pane actual browser witness'}
        $spatial=$spatialLines[0] | ConvertFrom-Json
        foreach($name in 'pass','actualAngularDropdown','productionDirectionalCommand','actualFourXterms','noNeighborDisabled','heldReleaseOnly','crossFocusNoTX','escapeCloses','keyboardNavigation','statePreserved'){if($spatial.$name -ne $true){throw "Missing RC31 spatial pane witness: $name"}}
        if(($spatial.geometry -join ',') -cne 'A,B,D,B,A' -or $spatial.unexpectedTX -ne 0 -or ($spatial.positiveTX -join ',') -cne '120'){throw 'RC31 spatial pane exact geometry/TX witness missing'}
        Tool rc30-address-prefill-jit node.exe @('tabby-core/test/workspaceAddressEntry.browser.mjs')
        $a30=@(Get-Content -LiteralPath "$logs\rc30-address-prefill-jit.log")
        if(@($a30 | Where-Object {$_ -ceq 'WORKSPACE_ADDRESS_IPV6_PASS: canonical prefill, scoped invalid rejection, default Cancel, explicit exact IPv6 launch, no unintended TX'}).Count -ne 1){throw 'Missing exact RC32 IPv6 trusted entry witness'}
        if(@($a30 | Where-Object {$_ -ceq 'WORKSPACE_ADDRESS_PREFILL_PASS: exact endpoint selected, real typing replaces, serial/local/invalid blank, no extra dialogs/launch/terminal TX'}).Count -ne 1 -or @($a30 | Where-Object {$_ -ceq 'WORKSPACE_ADDRESS_BROWSER_PASS: real Pug/Angular trusted buttons+keyboard, 800px/restore, exact 2 explicitly confirmed launch adapters, Cancel/return-to-editor protected against actual queued xterm focus and late window IPC, stale/tab/host-key/failure guarded, only deliberate terminal Escape TX'}).Count -ne 1){throw 'Missing exact RC30 address prefill and original browser witnesses'}
        Tool rc28-session-import-jit node.exe @('tabby-core/test/windTermSessionImport.browser.mjs')
        $importLines=@(Get-Content -LiteralPath "$logs\rc28-session-import-jit.log" | Where-Object {$_ -match '^\{"pass":true,"actualNativeFileChooser":'})
        if($importLines.Count -ne 1){throw 'Missing exact RC28 WindTerm session import JIT witness'}
        $migration=$importLines[0] | ConvertFrom-Json
        foreach($name in 'pass','actualNativeFileChooser','previewExact','credentialGuard','heldOutsideZero','forcedCloseZero','staleContext','saveRollback','exactHierarchy','repeatImportZero'){if($migration.$name -ne $true){throw "Missing RC28 migration JIT witness: $name"}}
        if($migration.sourceRows -ne 6 -or $migration.imported -ne 2 -or $migration.skipped -ne 4 -or $migration.conflicts -ne 2 -or ($migration.deliberateTX -join ',') -cne '122'){throw 'RC28 migration import/skip/positive terminal proof missing'}
        $cdkMeta=Join-Path $work 'node_modules\@angular\cdk\package.json'
        if(!(Test-Path -LiteralPath $cdkMeta -PathType Leaf) -or (Get-Content -LiteralPath $cdkMeta -Raw | ConvertFrom-Json).version -cne '15.2.9'){throw 'Wrong root locked Angular CDK fixture version'}
        Tool rc26-tab-drag-jit node.exe @('tabby-core/test/tabDragOrder.browser.mjs')
        $dragFinal=@(Get-Content -LiteralPath "$logs\rc26-tab-drag-jit.log" | Where-Object {$_ -match '^\{"pass":true,"inside":'})
        $dragCases=@(Get-Content -LiteralPath "$logs\rc26-tab-drag-jit.log" | Where-Object {$_ -match '^\{"click":'})
        if($dragFinal.Count -ne 1 -or $dragCases.Count -ne 1){throw 'Missing exact RC26 actual CDK pointer result'}
        $df=$dragFinal[0] | ConvertFrom-Json
        $dc=$dragCases[0] | ConvertFrom-Json
        $insideEvent=@($df.inside.events | Where-Object {$_.kind -ceq 'drop'})
        $outsideEvent=@($df.outside.events | Where-Object {$_.kind -ceq 'drop'})
        if(!$df.pass -or $df.inside.changes -ne 1 -or ($df.inside.order -join ',') -cne 'P1,P2,A,C,B' -or $insideEvent.Count -ne 1 -or !$insideEvent[0].same -or !$insideEvent[0].over -or $df.outside.changes -ne 0 -or ($df.outside.order -join ',') -cne 'P1,P2,A,B,C' -or $outsideEvent.Count -ne 1 -or !$outsideEvent[0].same -or $outsideEvent[0].over){throw 'RC26 actual CDK inside/outside order or mutation evidence missing'}
        foreach($name in 'inside','outside'){if($df.$name.active -cne 'A' -or $df.$name.leaf -cne 'A2' -or $df.$name.connects -ne 0 -or @($df.$name.tx).Count -ne 0){throw "RC26 actual CDK peer scope failed: $name"}}
        if(($dc.stale.kind -join ',') -cne 'pin,swap,close-other,transient,replace,remove' -or @($dc.stale|Where-Object {$_.result.changes -ne 0 -or $_.result.connects -ne 0 -or @($_.result.tx).Count -ne 0}).Count -ne 0 -or $dc.noOp.changes -ne 0 -or $dc.verticalOutside.changes -ne 0 -or ($dc.unpinned.order -join ',') -cne 'P1,P2,B,A,C' -or ($dc.pinned.order -join ',') -cne 'P2,P1,A,B,C' -or ($dc.vertical.order -join ',') -cne 'P1,P2,A,C,B' -or @($dc.positive.tx).Count -ne 1 -or $dc.positive.tx[0].peer -cne 'A2' -or ($dc.positive.tx[0].hex -join ',') -cne '120'){throw 'RC26 actual CDK stale/pin/vertical/deliberate key proof failed'}
        Tool rc27-ymodem-receive-jit node.exe @('tabby-serial/test/ymodemReceive.browser.mjs')
        $yrLines=@(Get-Content -LiteralPath "$logs\rc27-ymodem-receive-jit.log" | Where-Object {$_ -match '^\{"pass":true,"trustedClicks":'})
        if($yrLines.Count -ne 1){throw 'Missing exact RC27 actual YMODEM receive browser witness'}
        $yr=$yrLines[0] | ConvertFrom-Json
        foreach($name in 'pass','actualAngularPug','productionReceiveMethods','productionTransferController','unarmedZeroTX','defaultCancel','staleAwayBackZeroTX','activeCancelQuarantine','nativeDialogAdapter'){if($yr.$name -ne $true){throw "Missing RC27 YMODEM receive JIT witness: $name"}}
        if($yr.trustedClicks -lt 15 -or @($yr.explicitSaved).Count -ne 1 -or $yr.explicitSaved[0].path -cne '/owned-test/selected.bin' -or ($yr.explicitSaved[0].bytes -join ',') -cne '0,4,24,255,26'){throw 'RC27 actual YMODEM trusted activation or exact declared bytes missing'}
        Tool rc29-zmodem-upload-jit node.exe @('tabby-serial/test/zmodemUpload.browser.mjs')
        $zLines=@(Get-Content -LiteralPath "$logs\rc29-zmodem-upload-jit.log" | Where-Object {$_ -match '^\{"pass":true,"trustedClicks":'})
        if($zLines.Count -ne 1){throw 'Missing exact RC29 ZMODEM browser witness'}
        $z=$zLines[0] | ConvertFrom-Json
        foreach($name in 'pass','actualAngularPug','actualTwoXterms','productionUploadMethods','productionTransferController','prearmZeroTX','preDrainNoReplay','defaultCancel','staleAwayBackZeroTX','explicitFinishOO','heldKeysNoCrossPeerTX','nativeDialogAdapter'){if($z.$name -ne $true){throw "Missing RC29 ZMODEM JIT witness: $name"}}
        if($z.trustedClicks -lt 12){throw 'Missing trusted RC29 ZMODEM controls'}
        foreach($name in 'batchNativeConsent','batchCRC16And32','batchStaleIdentityZeroTX','batchSkipStopsQueue'){if($z.$name -ne $true){throw "Missing RC35 actual Z batch guard $name"}}
        if($z.trustedClicks -lt 42){throw 'Missing RC35 actual Z batch trusted control sequence'}
        Tool rc27-serial-workbench-layout-jit node.exe @('tabby-serial/test/serialWorkbenchLayout.browser.mjs')
        $ysLayoutLines=@(Get-Content -LiteralPath "$logs\rc27-serial-workbench-layout-jit.log" | Where-Object {$_ -match '^\{"passed":true,"negativeControl":false,'})
        if($ysLayoutLines.Count -ne 1){throw 'Missing exact RC27 serial panel layout JIT witness'}
        $ysLayout=$ysLayoutLines[0] | ConvertFrom-Json
        if(!$ysLayout.passed -or $ysLayout.negativeControl -or ($ysLayout.results.width -join ',') -cne '1280,1024,800,800' -or ($ysLayout.results.height -join ',') -cne '762,762,762,600'){throw 'RC27 serial panel layout size matrix absent'}
        foreach($result in $ysLayout.results){foreach($snapshot in @($result.before,$result.after)){foreach($part in 'body','host','panel'){if($snapshot.$part.left -ne 0 -or $snapshot.$part.scroll -gt ($snapshot.$part.client+1)){throw 'RC27 serial panel horizontal overflow'}};if(@($snapshot.controls|Where-Object {$_.name -ceq 'Receive with YMODEM'}).Count -ne 1){throw 'RC27 actual YMODEM control layout missing'}}}
        Tool rc24-quickbar-picker-jit node.exe @('tabby-terminal/test/quickBarPickerHotkey.browser.mjs')
        $pickerText=Get-Content -LiteralPath "$logs\rc24-quickbar-picker-jit.log" -Raw
        if($pickerText -notmatch 'actual xterm unbound/bound/held/repeat F6' -or $pickerText -notmatch 'persisted binding reload PASS'){throw 'Actual QuickBar opt-in picker source gate incomplete'}
        Tool rc24-quickbar-native-modal-jit node.exe @('tabby-terminal/test/quickBarPickerNativeModal.browser.mjs')
        $modalText=Get-Content -LiteralPath "$logs\rc24-quickbar-native-modal-jit.log" -Raw
        if($modalText -notmatch 'Actual NgbModal QuickBar picker' -or $modalText -notmatch 'generic selector unchanged'){throw 'Actual QuickBar terminal-safe modal source gate incomplete'}
        Tool rc24-intelligent-ctrlc-jit node.exe @('tabby-terminal/test/intelligentCtrlC.browser.mjs')
        $ctrlC=Get-Content -LiteralPath "$logs\rc24-intelligent-ctrlc-jit.log" -Raw | ConvertFrom-Json
        if(!$ctrlC.pass -or $ctrlC.results.Count -ne 30){throw 'Missing exact 30 actual intelligent Ctrl+C cases'}
        foreach($case in $ctrlC.results | Where-Object {$_.protocol -in @('ssh','serial','local') -and $_.bound -eq $true -and $_.browse -eq $false}) {
          if($case.selected){if(@($case.after.tx).Count -ne 0 -or ($case.after.copies -join ',') -cne 'SELECTED'){throw 'Ordinary selected text Ctrl+C leaked bytes'}}
          else{if(@($case.after.tx).Count -ne 1 -or $case.after.tx[0].hex -cne '03'){throw 'Ordinary unselected Ctrl+C duplicate/missing interrupt'}}
        }
        $held=@($ctrlC.results | Where-Object {$null -ne $_.repeat -and $_.mode -in @('split','root')})
        if($held.Count -ne 4){throw 'Missing bound held Ctrl+C cross-scope evidence'}
        foreach($case in $held){if($case.selected){if(@($case.repeat.tx).Count -ne 0 -or ($case.repeat.copies -join ',') -cne 'SELECTED'){throw 'Held copy leaked bytes'}}else{$expected=if($case.mode -eq 'split'){2}else{3};if(@($case.repeat.tx).Count -ne $expected -or @($case.repeat.tx | Where-Object {$_.hex -cne '03'}).Count -ne 0){throw 'Held interrupt duplicate or scope mismatch'}}}

      } finally {
        foreach($link in $jitLinks){
          if(-not ((Get-Item -LiteralPath $link).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Refusing to remove non-junction source tool path'}
          & cmd.exe /c rmdir "$link"
          if($LASTEXITCODE -ne 0){throw 'Could not remove CI-only JIT junction'}
        }
        if($createdXtermScope){
          if(@(Get-ChildItem -LiteralPath $xtermScope -Force).Count -ne 0){throw 'Refusing to remove nonempty fixture-only xterm scope'}
          Remove-Item -LiteralPath $xtermScope
        }
        $env:CHROMIUM_EXECUTABLE=$null
      }

      # The independent heartbeat fixture admits fixed Dec 29 RX. The
      # writer now opens a zero-RX initial segment, so inject the same test
      # clock for it rather than relying on the host calendar date.
      $captureModel='scripts/test-capture-health.mjs'
      $captureOverlay=Join-Path $ci 'ci/winddeck-full-source/capture-health-model-fixed-clock.mjs'
      Pin (Join-Path $work $captureModel) 'f4cd877bea2019bdada1418cae14578b2b19cf0007e56f9af17675d1d63bfee1'
      Pin $captureOverlay 'dae1198561945ef7aa754fd220040e3c84b360b18719f3f90506a30e8cb40e53'
      Copy-Item -LiteralPath $captureOverlay -Destination (Join-Path $work $captureModel) -Force
      (git.exe diff -- $captureModel) | Set-Content -LiteralPath "$logs\build-only-capture-fixed-clock.diff" -Encoding UTF8
      Tool capture-health-model node.exe @('scripts/test-capture-health.mjs')
      Tool capture-health-lifecycle node.exe @('scripts/test-capture-health-lifecycle.mjs')
      # CI-only Windows ESM URL normalization for the already pinned identity test.
      # A Windows drive-qualified path is not a valid import() URL; preserve
      # the same actual compiler, assertions and exact 12-case acceptance.
      $identityTest='build/test/independentIdentity.test.cjs'
      $identityBefore=[IO.File]::ReadAllText((Join-Path $work $identityTest),[Text.UTF8Encoding]::new($false))
      $oldImport="await import(require.resolve('@angular/compiler'))"
      $newImport="await import(require('node:url').pathToFileURL(require.resolve('@angular/compiler')).href)"
      if([regex]::Matches($identityBefore,[regex]::Escape($oldImport)).Count -ne 1){throw 'Pinned identity test import expression drift'}
      [IO.File]::WriteAllText((Join-Path $work $identityTest),$identityBefore.Replace($oldImport,$newImport),[Text.UTF8Encoding]::new($false))
      (git.exe diff -- $identityTest) | Set-Content -LiteralPath "$logs\build-only-identity-test-url.diff" -Encoding UTF8
      Tool independent-identity node.exe @('--test','--test-reporter=tap','build/test/independentIdentity.test.cjs')
      Assert-Tap independent-identity 12
      # The candidate gate includes three actual synthetic Python-peer cases on Windows.
    }
    Tool webpack $yarn @('run','build')
    'Native dependencies, tests and the Angular/Electron webpack source build passed. No installer, GUI or physical-device acceptance.' | Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Encoding UTF8
    if($Mode -ne 'Package'){return}
    # Only later candidate packaging phase reaches this point.
    $vswhere=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    $vs=& $vswhere -latest -products '*' -version '[17.0,18.0)' -requires Microsoft.Component.MSBuild Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath | Select-Object -First 1
    if(!$vs){throw 'Missing VS2022 v143'}
    $msbuild="$vs\MSBuild\Current\Bin\MSBuild.exe"
    $kits=(Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots').KitsRoot10.TrimEnd('\')
    $sdk=Get-ChildItem "$kits\Include" -Directory -Filter '10.*' | Where-Object {(Test-Path "$($_.FullName)\um\Windows.h") -and (Test-Path "$kits\Lib\$($_.Name)\um\x64\kernel32.lib") -and (Test-Path "$kits\Lib\$($_.Name)\ucrt\x64\ucrt.lib")} | Sort-Object {[version]$_.Name} -Descending | Select-Object -First 1
    if(!$sdk){throw 'Missing Windows SDK'}
    Invoke-WebRequest -UseBasicParsing -Uri 'https://aka.ms/vs/17/release/vc_redist.x64.exe' -OutFile 'build\vc_redist.exe' -TimeoutSec 300
    $sig=Get-AuthenticodeSignature 'build\vc_redist.exe'
    if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation(,|$)'){throw 'Invalid Microsoft redist signature'}
    Get-FileHash 'build\vc_redist.exe' | Out-File "$logs\redist-hash.txt"
    Tool uac $msbuild @('tabby-uac\UAC.sln','/p:Configuration=Release','/p:Platform=x64','/p:PlatformToolset=v143',"/p:WindowsTargetPlatformVersion=$($sdk.Name)",'/verbosity:minimal')
    $helper=Get-ChildItem tabby-uac -Recurse -File -Filter UAC.exe | Where-Object FullName -Match '\\Release\\' | Select-Object -First 1
    if(!$helper){throw 'UAC.exe missing'}
    Copy-Item $helper.FullName extras\UAC.exe -Force
    $prepackage='scripts/prepackage-plugins.mjs'
    $source=Get-Content -LiteralPath $prepackage -Raw
    $needle='yarn install --force --production'
    if([regex]::Matches($source,[regex]::Escape($needle)).Count -ne 1){throw 'Prepackage script drift'}
    [IO.File]::WriteAllText((Join-Path $work $prepackage),$source.Replace($needle,'yarn install --force --frozen-lockfile --production'),[Text.UTF8Encoding]::new($false))
    (git.exe diff -- $prepackage) | Set-Content -LiteralPath "$logs\build-only-prepackage.diff" -Encoding UTF8
    Tool prepackage node.exe @('scripts/prepackage-plugins.mjs')
    Tool package node.exe @('scripts/build-windows.mjs')
    $out=Join-Path $env:RUNNER_TEMP 'windterm-unsigned-packages'
    New-Item -ItemType Directory -Path $out | Out-Null
    $setup=@(Get-ChildItem dist -File -Filter 'winddeck-0.1.0-rc.35-setup-x64.exe' | Where-Object Length -GT 0)
    $portable=@(Get-ChildItem dist -File -Filter 'winddeck-0.1.0-rc.35-portable-x64.zip' | Where-Object Length -GT 0)
    if($setup.Count -ne 1 -or $portable.Count -ne 1){throw 'Expected exactly one installer and portable ZIP'}
    Copy-Item $setup[0].FullName $out
    $target=Join-Path $out ($portable[0].BaseName+'-with-crt.zip')
    Copy-Item $portable[0].FullName $target
    $crt=Get-ChildItem "$vs\VC\Redist\MSVC\*\x64\Microsoft.VC143.CRT" -Directory | Sort-Object {[version]$_.Parent.Parent.Name} -Descending | Select-Object -First 1
    if(!$crt){throw 'Missing VS2022 x64 CRT'}
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip=[IO.Compression.ZipFile]::Open($target,[IO.Compression.ZipArchiveMode]::Update)
    try{
      if(!$zip.GetEntry('WindDeck.exe')){throw 'Missing WindDeck.exe'}
      foreach($dll in 'vcruntime140.dll','vcruntime140_1.dll','msvcp140.dll'){
        foreach($entry in @($zip.Entries | Where-Object FullName -eq $dll)){$entry.Delete()}
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,(Join-Path $crt.FullName $dll),$dll) | Out-Null
      }
      # The earlier source/JIT-only pass missed a true packaged decorator
      # temporal-dead-zone. Inspect the exact bundled module inside this ZIP.
      $coreEntry=$zip.GetEntry('resources/builtin-plugins/tabby-core/dist/index.js')
      if(!$coreEntry){throw 'Missing exact packaged tabby-core module'}
      $coreReader=[IO.StreamReader]::new($coreEntry.Open(),[Text.Encoding]::UTF8)
      try{$coreBundle=$coreReader.ReadToEnd()}finally{$coreReader.Dispose()}
      $coreMeta=[regex]::Match($coreBundle,'(?s)SelectorService\.ctorParameters\s*=\s*\(\)\s*=>\s*\[(?<params>.*?)\];\s*SelectorService\s*=\s*__decorate\(\[(?<metadata>.*?)\],\s*SelectorService\);')
      if(!$coreMeta.Success){throw 'Missing exact bundled SelectorService constructor metadata'}
      $params=$coreMeta.Groups['params'].Value;$metadata=$coreMeta.Groups['metadata'].Value
      if($params -match '\bHotkeysService\b' -or $metadata -match '\bHotkeysService\b' -or $params -notmatch '\bInjector\b' -or $metadata -notmatch '\bInjector\b' -or $params -notmatch '\bNgbModal\b' -or $metadata -notmatch '\bNgbModal\b'){throw 'Unexpected eager bundled SelectorService HotkeysService dependency'}
      ('PACKAGED_SELECTOR_METADATA_PASS'+[Environment]::NewLine+$coreMeta.Value) | Set-Content -LiteralPath "$logs\rc24-packaged-selector-metadata.log" -Encoding UTF8
    }finally{$zip.Dispose()}
    # Preserve the exact upstream copyright/license and bundled Clink notices
    # alongside the unsigned package. Do not rewrite the package binaries.
    $noticeFiles=[ordered]@{
      'LICENSE'=@('LICENSE-Tabby.txt','ac295694b9f56e90dce3cf58313ed891d0bd9178adec02d8503a0c07d9d34c68')
      'extras/clink/LICENSE'=@('LICENSE-Clink-GPLv3.txt','5f631fae467c82b8cd28fd1ec425c816895a35f9d94e36bee0e0164570e8e0f6')
      'extras/clink/CHANGES'=@('CHANGES-Clink.txt','79329e83a3a13526fbab8036d039ea87aa0e60f256f021b42736d4e7c48e3f7c')
    }
    foreach($src in $noticeFiles.Keys){
      $from=Join-Path $work $src
      $to=Join-Path $out ($noticeFiles[$src][0])
      Pin $from ($noticeFiles[$src][1])
      Copy-Item -LiteralPath $from -Destination $to
      Pin $to ($noticeFiles[$src][1])
    }
    @"
Experimental independent Tabby-derived Windows terminal candidate (not an official Tabby or WindTerm release).
Original pinned Tabby source (MIT): https://github.com/Eugeny/tabby/tree/$base
Exact public WindDeck complete source: https://github.com/CoderLeoX/WindDeck/tree/$sourceCommit
Exact independent source snapshot tree: $tree
Candidate package version: 0.1.0-rc.35 (runner-local version tag only; no public release/tag)
Bundled Clink v1.7.6 source (GPLv3): https://github.com/chrisant996/clink/tree/d9907d63aa0badd094043e71daae2269c81d0ac2
The accompanying exact upstream Tabby MIT text and Clink license/CHANGES are retained; Electron/Chromium notices remain in their archive.
Unsigned engineering candidate for isolated evaluation only; no formal release and no assurance of legal compliance.
"@ | Set-Content -LiteralPath "$out\NOTICE.txt" -Encoding ASCII
    Get-ChildItem $out -File | ForEach-Object { $hash=Get-FileHash $_.FullName -Algorithm SHA256; "$($hash.Hash.ToLowerInvariant())  $($_.Name)" } | Set-Content "$out\SHA256SUMS" -Encoding ASCII
    'Unsigned installer and portable archive staged as Actions artifacts only. New independent app identity, actual installed co-existence smoke follows. No release or GUI/physical acceptance.' | Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Encoding UTF8
} finally { Set-Location $initial }
