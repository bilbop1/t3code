import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { threadGroupName } from "@t3tools/client-runtime/state/thread-groups";
import {
  renameThreadGroupFolderPatch,
  threadGroupFolderPatch,
} from "@t3tools/client-runtime/state/thread-group-folders";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { AppTextInput } from "../../components/ui/AppText";
import { FitSheet } from "../../components/ui/FitSheet";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { readThreadGroupFolders, updateThreadGroupFolders } from "../../state/threadGroupFolders";

type Params =
  | { readonly kind: "create"; readonly groupId: string }
  | { readonly kind: "rename"; readonly folder: string };

/** Names a new folder for a thread group, or renames one. */
export function ThreadGroupFolderSheet({ route }: StaticScreenProps<Params>) {
  const { params } = route;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const [name, setName] = useState(params.kind === "rename" ? params.folder : "");
  const folderName = threadGroupName(name);
  const save = () => {
    if (folderName === null) return;
    void updateThreadGroupFolders(
      params.kind === "rename"
        ? renameThreadGroupFolderPatch(readThreadGroupFolders(), params.folder, folderName)
        : threadGroupFolderPatch([{ id: params.groupId }], folderName),
      m,
    );
    navigation.goBack();
  };
  return (
    <FitSheet
      avoidsKeyboard
      keyboardShouldPersistTaps="handled"
      header={
        <SheetHeader
          title={params.kind === "rename" ? gt`Rename folder` : gt`New folder`}
          onCancel={() => navigation.goBack()}
          confirm={{ label: gt`Save`, disabled: folderName === null, onPress: save }}
        />
      }
    >
      <AppTextInput
        className="min-h-12 rounded-xl bg-subtle px-4 text-base"
        accessibilityLabel={gt`Folder name`}
        placeholder={gt`Folder name`}
        maxLength={80}
        autoFocus
        returnKeyType="done"
        value={name}
        onChangeText={setName}
        onSubmitEditing={save}
      />
    </FitSheet>
  );
}
