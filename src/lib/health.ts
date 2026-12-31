/** One problem for the page "System health" of admin, see the message "getHealth" in the ioBroker docs. */
export interface HealthFinding {
    /** Kind of the finding. Must stay the same between versions, users switch findings off by it. */
    check: string;
    /** How bad it is */
    severity: 'error' | 'warning' | 'info';
    /** Area of the system health */
    lens: 'running' | 'config' | 'devices' | 'security' | 'recovery' | 'tidy';
    /** Title for all findings of this kind */
    title: ioBroker.Translated;
    /** What is wrong and what to do */
    message: ioBroker.Translated;
}

/** What the adapter knows about its login. */
export interface LoginCondition {
    /** The cookies worked for the last request */
    loggedIn: boolean;
    /** Username and password are configured */
    canLogin: boolean;
    /** The password is not entered anymore, because it failed too often */
    passwordLoginStopped: boolean;
    /** Attempts to get new cookies that failed in a row */
    failedLogins: number;
}

const LOGIN_STOPPED: HealthFinding = {
    check: 'loginStopped',
    severity: 'error',
    lens: 'running',
    title: {
        en: 'Google login stopped',
        de: 'Google-Anmeldung gestoppt',
        ru: 'Вход в Google остановлен',
        pt: 'Início de sessão no Google interrompido',
        nl: 'Google-aanmelding gestopt',
        fr: 'Connexion à Google arrêtée',
        it: 'Accesso a Google interrotto',
        es: 'Inicio de sesión en Google detenido',
        pl: 'Logowanie do Google zatrzymane',
        uk: 'Вхід у Google зупинено',
        'zh-cn': 'Google 登录已停止',
    },
    message: {
        en: 'The login failed several times, so the password is not entered automatically anymore to protect the account. Check username and password. Then set the state info.currentCookies to an empty text or restart the instance, and confirm the login on your phone if Google asks for it.',
        de: 'Die Anmeldung ist mehrmals fehlgeschlagen. Zum Schutz des Kontos wird das Passwort nicht mehr automatisch eingegeben. Bitte Benutzername und Passwort prüfen, dann den State info.currentCookies auf einen leeren Text setzen oder die Instanz neu starten und die Anmeldung am Handy bestätigen, falls Google danach fragt.',
        ru: 'Вход несколько раз не удался, поэтому для защиты аккаунта пароль больше не вводится автоматически. Проверьте имя пользователя и пароль. Затем очистите состояние info.currentCookies или перезапустите экземпляр и подтвердите вход на телефоне, если Google попросит.',
        pt: 'O início de sessão falhou várias vezes, por isso a palavra-passe já não é introduzida automaticamente para proteger a conta. Verifique o nome de utilizador e a palavra-passe. Depois defina o estado info.currentCookies como texto vazio ou reinicie a instância e confirme o início de sessão no telemóvel, se o Google o pedir.',
        nl: 'Het aanmelden is meerdere keren mislukt. Om het account te beschermen wordt het wachtwoord niet meer automatisch ingevoerd. Controleer gebruikersnaam en wachtwoord. Maak daarna de state info.currentCookies leeg of herstart de instantie en bevestig de aanmelding op uw telefoon als Google daarom vraagt.',
        fr: "La connexion a échoué plusieurs fois. Pour protéger le compte, le mot de passe n'est plus saisi automatiquement. Vérifiez le nom d'utilisateur et le mot de passe. Videz ensuite l'état info.currentCookies ou redémarrez l'instance, et confirmez la connexion sur votre téléphone si Google le demande.",
        it: "L'accesso non è riuscito più volte. Per proteggere l'account, la password non viene più inserita automaticamente. Controllare nome utente e password. Poi svuotare lo stato info.currentCookies o riavviare l'istanza e confermare l'accesso sul telefono se Google lo richiede.",
        es: 'El inicio de sesión falló varias veces, por lo que la contraseña ya no se introduce automáticamente para proteger la cuenta. Compruebe el usuario y la contraseña. Después vacíe el estado info.currentCookies o reinicie la instancia y confirme el inicio de sesión en su teléfono si Google lo pide.',
        pl: 'Logowanie nie powiodło się kilka razy, dlatego dla ochrony konta hasło nie jest już wpisywane automatycznie. Sprawdź nazwę użytkownika i hasło. Następnie wyczyść stan info.currentCookies lub uruchom ponownie instancję i potwierdź logowanie na telefonie, jeśli Google o to poprosi.',
        uk: 'Вхід кілька разів не вдався, тому для захисту облікового запису пароль більше не вводиться автоматично. Перевірте ім’я користувача та пароль. Потім очистьте стан info.currentCookies або перезапустіть екземпляр і підтвердьте вхід на телефоні, якщо Google попросить.',
        'zh-cn':
            '登录多次失败，为保护账号，不再自动输入密码。请检查用户名和密码，然后将状态 info.currentCookies 设为空文本或重启实例；如果 Google 要求，请在手机上确认登录。',
    },
};

const COOKIE_EXPIRED: HealthFinding = {
    check: 'cookieExpired',
    severity: 'error',
    lens: 'running',
    title: {
        en: 'Google cookie does not work',
        de: 'Google-Cookie funktioniert nicht',
        ru: 'Cookie Google не работает',
        pt: 'O cookie do Google não funciona',
        nl: 'Google-cookie werkt niet',
        fr: 'Le cookie Google ne fonctionne pas',
        it: 'Il cookie di Google non funziona',
        es: 'La cookie de Google no funciona',
        pl: 'Plik cookie Google nie działa',
        uk: 'Cookie Google не працює',
        'zh-cn': 'Google Cookie 无效',
    },
    message: {
        en: 'Google does not accept the cookie and no username and password are configured. Copy a new cookie from a browser into the state info.currentCookies, or enter username and password in the settings.',
        de: 'Google akzeptiert den Cookie nicht, und es sind weder Benutzername noch Passwort eingetragen. Bitte einen neuen Cookie aus einem Browser in den State info.currentCookies kopieren oder Benutzername und Passwort in den Einstellungen eintragen.',
        ru: 'Google не принимает cookie, а имя пользователя и пароль не заданы. Скопируйте новый cookie из браузера в состояние info.currentCookies или введите имя пользователя и пароль в настройках.',
        pt: 'O Google não aceita o cookie e não há nome de utilizador nem palavra-passe configurados. Copie um novo cookie de um navegador para o estado info.currentCookies ou introduza o nome de utilizador e a palavra-passe nas definições.',
        nl: 'Google accepteert de cookie niet en er zijn geen gebruikersnaam en wachtwoord ingesteld. Kopieer een nieuwe cookie uit een browser naar de state info.currentCookies of vul gebruikersnaam en wachtwoord in bij de instellingen.',
        fr: "Google n'accepte pas le cookie et aucun nom d'utilisateur ni mot de passe n'est configuré. Copiez un nouveau cookie depuis un navigateur dans l'état info.currentCookies ou saisissez le nom d'utilisateur et le mot de passe dans les paramètres.",
        it: 'Google non accetta il cookie e non sono configurati nome utente e password. Copiare un nuovo cookie da un browser nello stato info.currentCookies oppure inserire nome utente e password nelle impostazioni.',
        es: 'Google no acepta la cookie y no hay usuario ni contraseña configurados. Copie una cookie nueva de un navegador en el estado info.currentCookies o introduzca el usuario y la contraseña en los ajustes.',
        pl: 'Google nie akceptuje pliku cookie, a nazwa użytkownika i hasło nie są skonfigurowane. Skopiuj nowy plik cookie z przeglądarki do stanu info.currentCookies lub wpisz nazwę użytkownika i hasło w ustawieniach.',
        uk: 'Google не приймає cookie, а ім’я користувача та пароль не вказані. Скопіюйте новий cookie з браузера у стан info.currentCookies або введіть ім’я користувача та пароль у налаштуваннях.',
        'zh-cn':
            'Google 不接受该 Cookie，并且未配置用户名和密码。请从浏览器复制新的 Cookie 到状态 info.currentCookies，或在设置中输入用户名和密码。',
    },
};

/**
 * Tell what the user has to repair. Only reports what the adapter does not get repaired on its own.
 *
 * @param login - what the adapter knows about its login
 * @returns list of problems, empty if everything is fine
 */
export function getHealthFindings(login: LoginCondition): HealthFinding[] {
    if (login.loggedIn) {
        return [];
    }
    if (!login.canLogin) {
        return login.failedLogins > 0 ? [COOKIE_EXPIRED] : [];
    }
    return login.passwordLoginStopped ? [LOGIN_STOPPED] : [];
}
