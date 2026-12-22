package com.senaganlex.quench.auth;

import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;
import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.Executor;

@CapacitorPlugin(name = "GoogleAuth")
public class GoogleAuthPlugin extends Plugin {
    @PluginMethod
    public void signIn(PluginCall call) {
        String serverClientId = call.getString("serverClientId");
        String nonce = call.getString("nonce");
        if (serverClientId == null || !serverClientId.endsWith(".apps.googleusercontent.com")
            || nonce == null || !nonce.matches("[a-f0-9]{64}")) {
            call.reject("Google sign-in configuration is invalid.");
            return;
        }

        GetGoogleIdOption googleOption = new GetGoogleIdOption.Builder()
            .setFilterByAuthorizedAccounts(false)
            .setServerClientId(serverClientId)
            .setNonce(nonce)
            .build();
        GetCredentialRequest request = new GetCredentialRequest.Builder()
            .addCredentialOption(googleOption)
            .build();
        CredentialManager manager = CredentialManager.create(getContext());
        Executor executor = getActivity().getMainExecutor();
        manager.getCredentialAsync(getActivity(), request, null, executor,
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override
                public void onResult(GetCredentialResponse response) {
                    Credential credential = response.getCredential();
                    if (!(credential instanceof CustomCredential)
                        || !GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                        call.reject("Google did not return a supported identity credential.");
                        return;
                    }
                    try {
                        GoogleIdTokenCredential googleCredential = GoogleIdTokenCredential.createFrom(
                            ((CustomCredential) credential).getData()
                        );
                        JSObject result = new JSObject();
                        result.put("credential", googleCredential.getIdToken());
                        call.resolve(result);
                    } catch (Exception exception) {
                        call.reject("Google returned an invalid identity credential.", exception);
                    }
                }

                @Override
                public void onError(GetCredentialException exception) {
                    String message = exception instanceof NoCredentialException
                        ? "No Google account is available on this device. Add a Google account or try another sign-in method."
                        : exception instanceof GetCredentialCancellationException
                            ? "Google sign-in was cancelled."
                            : "Google sign-in could not be completed. Check the Android OAuth configuration and try again.";
                    call.reject(message, exception);
                }
            }
        );
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        CredentialManager manager = CredentialManager.create(getContext());
        manager.clearCredentialStateAsync(
            new ClearCredentialStateRequest(), null, getActivity().getMainExecutor(),
            new CredentialManagerCallback<Void, ClearCredentialException>() {
                @Override
                public void onResult(Void result) { call.resolve(); }
                @Override
                public void onError(ClearCredentialException exception) {
                    call.reject("Google credential state could not be cleared.", exception);
                }
            }
        );
    }
}
