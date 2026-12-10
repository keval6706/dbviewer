/** Test-only credentials for the containers in docker-compose.test.yml. */
export const PG = { host: '127.0.0.1', port: 55432, user: 'ds_test', password: 'ds_test_pw', database: 'ds_test', ssl: false, sslVerify: true };
// MySQL 8 refuses caching_sha2_password logins over plain TCP until the server has cached the password,
// so connect over TLS. The container uses an auto-generated self-signed certificate.
export const MY = { host: '127.0.0.1', port: 53306, user: 'ds_test', password: 'ds_test_pw', database: 'ds_test', ssl: true, sslVerify: false };
