@echo off
:: Garante codificação UTF-8 para exibir acentos corretamente no prompt
chcp 65001 > nul
setlocal

:: Garante que o instalador execute a partir da raiz do repositório
cd /d "%~dp0\.."
echo ==============================================================================
echo 🦾 J.A.R.V.I.S. - SISTEMA DE INSTALAÇÃO AUTOMÁTICA (WINDOWS)
echo ==============================================================================

:: 1. Verificação do Node.js
where node >nul 2>nul
if errorlevel 1 (
    echo [ERRO] Node.js não foi detectado no sistema.
    echo [ERRO] Instale o Node.js 26 ou superior em https://nodejs.org/en/download
    echo [ERRO] Abra um novo terminal e execute este instalador novamente.
    pause
    exit /b 1
)

:: 2. Validação Rígida da Versão do Node.js (Requer v26+)
set "NODEMAJOR="
for /f %%v in ('node -p "process.versions.node.split('.')[0]"') do set "NODEMAJOR=%%v"
if not defined NODEMAJOR (
    echo [ERRO] Não foi possível determinar a versão do Node.js. Verifique sua instalação.
    pause
    exit /b 1
)
if %NODEMAJOR% LSS 26 (
    echo [ERRO] O Jarvis requer o Node.js na versão 26 ou superior.
    echo [ERRO] Sua versão atual detectada é a v%NODEMAJOR%. Por favor, atualize em https://nodejs.org
    pause
    exit /b 1
)

:: 3. Instalação das Dependências do Frontend (Painel Web)
echo.
echo [1/4] Instalando dependências do Painel Web (Frontend TanStack)...
call npm install --no-audit --no-fund || (echo [ERRO] Falha ao instalar dependências do Frontend. & pause & exit /b 1)

:: 4. Instalação das Dependências do Servidor Local (Backend)
echo.
echo [2/4] Instalando dependências do Serviço Local (Backend Node)...
if exist server (
    pushd server
    call npm install --no-audit --no-fund || (echo [ERRO] Falha ao instalar dependências do Servidor. & popd & pause & exit /b 1)
    popd
) else (
    echo [ERRO] Direitório /server não encontrado! Verifique a integridade do repositório.
    pause
    exit /b 1
)

:: 5. Criação da Estrutura de Pastas e Configuração de Ambiente (.env)
echo.
echo [3/4] Estruturando diretórios locais de persistência...
if not exist data mkdir data

if not exist .env (
    echo [4/4] Criando arquivo de configuração .env a partir do modelo...
    if exist .env.example (
        copy .env.example .env > nul
        
        echo [INSTALADOR] Gerando chave de criptografia de segurança AES-256 local...
        :: Usa o próprio Node recém-validado para gerar uma chave aleatória e segura no .env
        for /f "delims=" %%g in ('node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"') do set "SECRET_HEX=%%g"
        
        :: Atualiza a linha ENCRYPTION_KEY dentro do .env criado
        powershell -Command "(Get-Content .env) -replace 'ENCRYPTION_KEY=.*', 'ENCRYPTION_KEY=%SECRET_HEX%' | Set-Content .env" 2>nul
        echo [INSTALADOR] Chave de segurança aplicada com sucesso ao seu .env!
    ) else (
        echo [AVISO] .env.example não encontrado. Lembre-se de criar seu arquivo .env manualmente.
    )
) else (
    echo [4/4] Arquivo .env existente detectado. Pulando etapa de criação para proteger seus dados.
)

:: 6. Finalização e Próximos Passos
echo.
echo ==============================================================================
echo 🎉 INSTALAÇÃO CONCLUÍDA COM SUCESSO!
echo ==============================================================================
echo.
echo 💻 Para iniciar o J.A.R.V.I.S. em segundo plano: scripts\jarvis.cmd
echo 🎙️ Para ativar clonagem de voz local (opcional): scripts\instalar-voz.cmd
echo.
pause
endlocal
